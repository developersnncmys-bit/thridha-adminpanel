// Helpers for saree image handling.
//
// Storage model: images live on Cloudinary. Uploads go through OUR
// backend (POST /api/upload) which holds the signed Cloudinary
// credentials — the admin browser never sees the api_secret. The
// backend returns the https URL, which we save on the product's
// `image` / `images[].url` fields. Legacy products may still hold
// `data:image` URLs — those keep rendering fine.
import { getToken } from '../api/client'

// Prod is wired to the Vercel backend during the current rollout. When
// the live api.thridhavarnam.com domain is attached to a backend again,
// flip this URL and the matching entry in src/api/client.js in one go.
const BASE =
  import.meta.env.VITE_API_URL ||
  // (import.meta.env.PROD ? 'http://localhost:5000/api' : '/api')
  (import.meta.env.PROD ? 'https://thridha-backend.vercel.app/api' : '/api')
  // (import.meta.env.PROD ? 'https://api.thridhavarnam.com/api' : '/api')

export const isImageSrc = (v) =>
  typeof v === 'string' && (v.startsWith('data:image') || v.startsWith('http') || v.startsWith('/'))

// Return a CDN URL that asks the image CDN to resize + reformat the
// image for the requested display width. The admin panel previously
// rendered raw originals (3–20 MB each) as 300 px card thumbnails — a
// single Products grid page view was ~12 MB of Bunny bandwidth, and
// admins open that page dozens of times a day.
//
// Supported CDNs:
//   - Bunny Optimizer (anything on *.b-cdn.net) — query params
//   - Cloudinary legacy (res.cloudinary.com) — URL path segment
// Anything else (data: URLs, /public assets, external URLs) is
// returned untouched. Safe to call anywhere, idempotent.
export function thumb(url, width = 400) {
  if (!url || typeof url !== 'string') return url
  if (url.startsWith('data:') || url.length < 8) return url
  // Bunny Image Optimizer — add width + format=auto + quality=85.
  if (url.includes('.b-cdn.net')) {
    try {
      const u = new URL(url)
      if (!u.searchParams.has('width')) u.searchParams.set('width', String(width))
      if (!u.searchParams.has('format')) u.searchParams.set('format', 'auto')
      if (!u.searchParams.has('quality')) u.searchParams.set('quality', '85')
      return u.toString()
    } catch {
      return url
    }
  }
  // Cloudinary — inject a transform segment after /upload/.
  if (url.includes('res.cloudinary.com')) {
    if (url.includes('f_auto') || url.includes('q_auto')) return url
    return url.replace('/upload/', `/upload/f_auto,q_auto,w_${width},c_limit/`)
  }
  return url
}

// Max long edge (in CSS px) we'll upload. The backend then runs its own
// Sharp pass to cap at 1920 px, so client-side resize only needs to get
// the file *down to a sane size* — not to the final display dimensions.
// 2048 keeps enough resolution for Sharp to produce a crisp 1920 px
// output after one more resize step, while slashing the bytes an admin's
// phone has to upload (a 20 MB camera JPEG becomes ~500 KB WebP here).
const CLIENT_MAX_LONG_EDGE = 2048
const CLIENT_WEBP_QUALITY = 0.85

// MIME types we'll route through canvas. SVG stays as-is (vector). HEIC
// / AVIF can't be decoded by every browser's canvas, so we pass those
// through unchanged — the backend handles them with Sharp.
const CANVAS_SAFE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
])

// Resize + re-encode an image file in the browser. Returns a File (same
// name, new WebP contents) on success, or the original file on any
// failure (unsupported format, OOM on large images, decode error, etc.).
// The backend has its own Sharp pipeline, so this is a bytes-on-the-wire
// optimisation, not a correctness-critical step.
async function resizeInBrowser(file) {
  if (!file || !CANVAS_SAFE_MIMES.has(file.type)) return file
  // Shortcut: tiny files aren't worth the canvas round-trip.
  if (file.size < 200 * 1024) return file

  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const { width: w, height: h } = bitmap
    const longEdge = Math.max(w, h)
    const scale = longEdge > CLIENT_MAX_LONG_EDGE ? CLIENT_MAX_LONG_EDGE / longEdge : 1
    const targetW = Math.round(w * scale)
    const targetH = Math.round(h * scale)

    // OffscreenCanvas when available (dedicated worker on mobile Safari
    // after iOS 16.4 + all modern desktops), plain canvas as fallback.
    let canvas
    if (typeof OffscreenCanvas === 'function') {
      canvas = new OffscreenCanvas(targetW, targetH)
    } else {
      canvas = document.createElement('canvas')
      canvas.width = targetW
      canvas.height = targetH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close?.()
      return file
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH)
    bitmap.close?.()

    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/webp', quality: CLIENT_WEBP_QUALITY })
      : await new Promise((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/webp', CLIENT_WEBP_QUALITY),
        )
    if (!blob) return file

    // If the re-encoded blob is somehow larger than the original (very
    // small source, already-optimised WebP), just send the original.
    if (blob.size >= file.size) return file

    // Preserve the admin's original filename for the toast message, but
    // swap the extension so the backend sees a WebP MIME. The server
    // path uses a random hex anyway so the filename only affects the
    // Multer multipart header.
    const base = file.name.replace(/\.[^.]+$/, '')
    return new File([blob], `${base}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    })
  } catch (err) {
    // Any decode / canvas / blob failure → send the original file. The
    // backend's Sharp pipeline will still catch it. Logging rather than
    // toasting since this is best-effort and successful uploads shouldn't
    // alarm the admin.
    console.warn('[upload] client resize failed, sending original:', err?.message || err)
    return file
  }
}

// Upload a single File to our backend. Client-side we shrink the file
// first — a phone / DSLR original can be 10-20 MB, and sending that over
// a mobile network is slow and burns admin mobile data. The backend
// then runs its own Sharp pass to cap at 1920 px and re-encode to
// WebP q=82 for Bunny Storage. Throws with a readable message on
// failure so the caller can toast it.
export async function uploadImage(file) {
  const prepared = await resizeInBrowser(file)

  const body = new FormData()
  body.append('file', prepared)

  const headers = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(`${BASE}/upload`, {
    method: 'POST',
    headers,
    body,
  })
  if (!res.ok) {
    let message = `Upload failed (${res.status})`
    try {
      const err = await res.json()
      if (err?.message) message = err.message
    } catch {}
    throw new Error(message)
  }
  const json = await res.json()
  if (!json.url) throw new Error('Server response missing url')
  return json.url
}
