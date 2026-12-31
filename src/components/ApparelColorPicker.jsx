// Colour picker for apparels.
// Stores value as "Name|#hex" (e.g. "Sky Blue|#4A90D9") so the storefront
// gets both a human-readable label and the exact swatch hex. If only a name
// is given without picking a hex it stores just the name; if only the picker
// is used without a name it stores just the hex — both are backwards compatible.
export default function ApparelColorPicker({
  value = '',
  onChange,
  placeholder = 'e.g. Sky Blue',
  className = '',
}) {
  // Parse stored value into name + hex parts.
  function parse(v) {
    if (!v) return { name: '', hex: '' }
    if (v.includes('|')) {
      const idx = v.indexOf('|')
      return { name: v.slice(0, idx).trim(), hex: v.slice(idx + 1).trim() }
    }
    if (/^#[0-9a-fA-F]{3,8}$/.test(v.trim())) return { name: '', hex: v.trim() }
    return { name: v.trim(), hex: '' }
  }

  function combine(name, hex) {
    const n = name.trim()
    const h = hex.trim()
    if (n && h) return `${n}|${h}`
    return n || h
  }

  const { name, hex } = parse(value)
  const previewHex = /^#[0-9a-fA-F]{3,8}$/.test(hex) ? hex : null

  function handleHex(e) {
    onChange(combine(name, e.target.value))
  }

  function handleName(e) {
    onChange(combine(e.target.value, hex))
  }

  function handleClear(e) {
    e.preventDefault()
    e.stopPropagation()
    onChange('')
  }

  return (
    <div className={`acp ${className}`}>
      {/* Colour swatch — clicking it opens the native colour picker */}
      <label className="acp-swatch-label" title="Pick colour">
        <input
          type="color"
          className="acp-native"
          value={previewHex || '#888888'}
          onChange={handleHex}
        />
        <span
          className="acp-swatch"
          style={previewHex ? { background: previewHex, borderColor: previewHex } : {}}
          aria-hidden="true"
        />
      </label>

      {/* Human-readable name */}
      <input
        type="text"
        className="acp-name"
        value={name}
        onChange={handleName}
        placeholder={placeholder}
        maxLength={40}
      />

      {/* Hex badge — read-only, shows what's picked */}
      {previewHex && (
        <span className="acp-hex-badge">{previewHex}</span>
      )}

      {(name || hex) && (
        <button type="button" className="acp-clear" onClick={handleClear} title="Clear">
          ×
        </button>
      )}
    </div>
  )
}
