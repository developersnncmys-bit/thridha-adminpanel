// Per-colour image manager for apparels.
// Groups the flat { url, color }[] into colour cards. Each card has its own
// image gallery and upload slot. Converts back to the flat array on every
// change so the backend schema stays unchanged.
//
// File inputs are triggered via refs (not <label> wrappers) so clicks on
// Remove / Set-primary / × buttons cannot accidentally open the file picker.
import { useEffect, useRef, useState } from 'react'
import { uploadImage, thumb, isImageSrc } from '../lib/image'
import { useToast } from '../context/ToastContext'
import ApparelColorPicker from './ApparelColorPicker'
import { IconTrash, IconUpload, IconPlus } from './icons'

function toGroups(images) {
  const groups = []
  const idx = new Map()
  for (const img of (images || [])) {
    const cv = img.color || ''
    if (!idx.has(cv)) {
      idx.set(cv, groups.length)
      groups.push({ colorValue: cv, urls: [] })
    }
    groups[idx.get(cv)].urls.push(img.url)
  }
  return groups
}

function fromGroups(groups) {
  return groups.flatMap((g) => g.urls.map((url) => ({ url, color: g.colorValue })))
}

export default function ColorVariants({ images = [], onChange, onGroupsChange }) {
  const toast = useToast()
  // One ref per colour group — avoids <label> wrappers that can intercept
  // clicks from sibling buttons.
  const fileRefs = useRef([])

  // Local state so empty groups (not yet uploaded) persist between renders.
  const [groups, setGroups] = useState(() => toGroups(images))

  // Track the last array WE sent up via onChange so the effect below can
  // tell the difference between "parent just loaded full data" (external
  // change → resync) and "we called onChange and got the prop echoed back"
  // (internal → don't wipe our in-progress empty colour groups).
  const lastSentRef = useRef(images)

  useEffect(() => {
    // `images` changed from outside (e.g. openEdit fetches the full record
    // after mounting with a sparse list row). Re-initialise local groups
    // so all saved colours become visible.
    if (images !== lastSentRef.current) {
      setGroups(toGroups(images))
      lastSentRef.current = images
    }
  }, [images])

  function update(newGroups) {
    setGroups(newGroups)
    // Only send groups that have images to the parent; empty groups are UI-only
    // placeholders until the user uploads at least one image.
    const nextImages = fromGroups(newGroups.filter((g) => g.urls.length > 0))
    lastSentRef.current = nextImages
    onChange(nextImages)
    // Report ALL groups (including photoless ones) so the parent can detect
    // colours that were named but not yet given a photo and block save.
    onGroupsChange?.(newGroups)
  }

  function addColor(e) {
    e.stopPropagation()
    update([...groups, { colorValue: '', urls: [] }])
  }

  function removeColor(e, gi) {
    e.stopPropagation()
    update(groups.filter((_, i) => i !== gi))
  }

  function setColorValue(gi, val) {
    update(groups.map((g, i) => (i === gi ? { ...g, colorValue: val } : g)))
  }

  function removeImage(e, gi, ii) {
    e.stopPropagation()
    update(
      groups.map((g, i) =>
        i === gi ? { ...g, urls: g.urls.filter((_, j) => j !== ii) } : g,
      ),
    )
  }

  function makePrimaryColor(e, gi) {
    e.stopPropagation()
    update([groups[gi], ...groups.filter((_, i) => i !== gi)])
  }

  function openFilePicker(e, gi) {
    e.stopPropagation()
    fileRefs.current[gi]?.click()
  }

  async function handleFiles(gi, fileList) {
    const files = Array.from(fileList)
    if (!files.length) return
    const results = await Promise.allSettled(files.map(uploadImage))
    const urls = []
    const failures = []
    results.forEach((r, fi) => {
      if (r.status === 'fulfilled') urls.push(r.value)
      else failures.push(files[fi]?.name || 'image')
    })
    if (urls.length) {
      update(
        groups.map((g, i) =>
          i === gi ? { ...g, urls: [...g.urls, ...urls].slice(0, 12) } : g,
        ),
      )
      toast.ok(`Uploaded ${urls.length} image${urls.length > 1 ? 's' : ''}`)
    }
    failures.forEach((name) => toast.bad(`${name}: upload failed`))
  }

  return (
    <div className="cv-root">
      {groups.length === 0 && (
        <p className="cv-empty">No colours yet. Click "Add colour" to start.</p>
      )}

      {groups.map((g, gi) => (
        <div key={gi} className="cv-group">
          {/* colour header */}
          <div className="cv-group-header">
            {gi === 0 && groups.length > 1 && (
              <span className="cv-primary-badge">Primary colour</span>
            )}
            <ApparelColorPicker
              className="cv-color-picker"
              value={g.colorValue}
              onChange={(v) => setColorValue(gi, v)}
              placeholder="Colour name e.g. Sky Blue"
            />
            <div className="cv-group-btns">
              {gi !== 0 && (
                <button
                  type="button"
                  className="btn-sm-ghost"
                  onClick={(e) => makePrimaryColor(e, gi)}
                >
                  Set primary
                </button>
              )}
              <button
                type="button"
                className="btn-sm-danger"
                onClick={(e) => removeColor(e, gi)}
                title="Remove this colour and its images"
              >
                <IconTrash size={13} /> Remove
              </button>
            </div>
          </div>

          {/* images for this colour */}
          <div className="cv-images">
            {g.urls.map((url, ii) => {
              const isPrimary = gi === 0 && ii === 0
              return (
                <div key={ii} className={`cv-img-tile ${isPrimary ? 'cv-primary' : ''}`}>
                  {isImageSrc(url)
                    ? <img src={thumb(url, 240)} alt={`${g.colorValue || 'image'} ${ii + 1}`} loading="lazy" />
                    : <span className="cv-img-fallback">👗</span>}
                  {isPrimary && <span className="cv-img-badge">Primary</span>}
                  <button
                    type="button"
                    className="cv-img-remove"
                    onClick={(e) => removeImage(e, gi, ii)}
                    title="Remove image"
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              )
            })}

            {/* upload trigger — div+ref instead of <label> so nearby button
                clicks cannot accidentally open the file picker */}
            <div
              className="cv-img-add"
              role="button"
              tabIndex={0}
              onClick={(e) => openFilePicker(e, gi)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openFilePicker(e, gi) }}
            >
              <IconUpload size={15} />
              <span>Add images</span>
            </div>
            <input
              ref={(el) => { fileRefs.current[gi] = el }}
              type="file"
              accept="image/png,image/jpeg"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => { handleFiles(gi, e.target.files); e.target.value = '' }}
            />
          </div>
        </div>
      ))}

      <button type="button" className="cv-add-btn" onClick={addColor}>
        <IconPlus size={14} /> Add colour
      </button>
    </div>
  )
}
