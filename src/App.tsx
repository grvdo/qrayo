import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser'
import { QRCodeSVG } from 'qrcode.react'
import { ArrowDownToLine, Camera, Check, FileImage, ImagePlus, LoaderCircle, Pause, Play, RotateCcw, ShieldCheck, Upload, X, Zap } from 'lucide-react'

declare global { interface Window { QRB: any } }

type Mode = 'send' | 'receive'
type CompressionProfile = 'balanced' | 'compact' | 'tiny'
type Received = { name: string; size: number; url: string }
const BLOCK_SIZE = 420
const MAX_BYTES = 10 * 1024 * 1024
const SPEEDS = { rapido: 180, estable: 280 } as const
const PROFILES: Record<CompressionProfile, { label: string; maxEdge: number; qualities: number[]; targetRatio: number; short: string }> = {
  balanced: { label: 'Equilibrada', maxEdge: 2048, qualities: [0.88, 0.82, 0.76], targetRatio: 0.82, short: 'Más detalle' },
  compact: { label: 'Ligera', maxEdge: 1440, qualities: [0.76, 0.66, 0.56], targetRatio: 0.56, short: 'Recomendada' },
  tiny: { label: 'Muy ligera', maxEdge: 960, qualities: [0.60, 0.50, 0.40], targetRatio: 0.32, short: 'Menos datos' },
}
const prettySize = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality))
}

async function optimizeImageForTransfer(source: File, profile: CompressionProfile): Promise<{ file: File; note: string }> {
  const mime = source.type.toLowerCase()
  if (mime === 'image/gif' || mime === 'image/svg+xml' || mime === 'image/webp') {
    return { file: source, note: 'Formato conservado tal cual.' }
  }
  if (!['image/jpeg', 'image/png', 'image/bmp'].includes(mime)) {
    return { file: source, note: 'Este formato se enviará sin cambios.' }
  }
  if (typeof createImageBitmap !== 'function') {
    return { file: source, note: 'Este navegador no ofrece compresión local; se conserva el original.' }
  }
  if (mime === 'image/png') {
    const head = new Uint8Array(await source.slice(0, Math.min(source.size, 512 * 1024)).arrayBuffer())
    const animated = Array.from({ length: Math.max(0, head.length - 4) }, (_, i) => i)
      .some(i => head[i] === 0x61 && head[i + 1] === 0x63 && head[i + 2] === 0x54 && head[i + 3] === 0x4c)
    if (animated) return { file: source, note: 'PNG animado detectado; se conserva para no perder fotogramas.' }
  }

  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(source)
    const preset = PROFILES[profile]
    const originalEdge = Math.max(bitmap.width, bitmap.height)
    const firstEdge = Math.min(originalEdge, preset.maxEdge)
    const edges = Array.from(new Set([firstEdge, Math.max(320, Math.round(firstEdge * 0.82)), Math.max(320, Math.round(firstEdge * 0.64))]))
    const candidates: Blob[] = []
    for (const edge of edges) {
      const scale = Math.min(1, edge / originalEdge)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d', { alpha: true })
      if (!context) continue
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      for (const quality of preset.qualities) {
        const blob = await toBlob(canvas, 'image/webp', quality)
        if (blob?.type === 'image/webp') candidates.push(blob)
      }
      canvas.width = 1
      canvas.height = 1
    }
    if (!candidates.length) return { file: source, note: 'No se pudo crear WebP; se conserva el original.' }

    const target = source.size * preset.targetRatio
    const withinTarget = candidates.filter(blob => blob.size <= target).sort((a, b) => b.size - a.size)
    const chosen = withinTarget[0] || candidates.sort((a, b) => a.size - b.size)[0]
    if (!chosen || chosen.size >= source.size) {
      return { file: source, note: 'El original ya pesa menos; se conserva sin cambios.' }
    }
    const stem = source.name.replace(/\.[^.]+$/, '') || 'imagen'
    const optimized = new File([chosen], `${stem}.webp`, { type: 'image/webp', lastModified: source.lastModified })
    const savedPercent = Math.round((1 - optimized.size / source.size) * 100)
    const dimensionsNote = chosen.size < source.size ? ` · lado largo máx. ${preset.maxEdge}px` : ''
    return { file: optimized, note: `${prettySize(source.size)} → ${prettySize(optimized.size)} · ${savedPercent}% menos${dimensionsNote}` }
  } catch {
    return { file: source, note: 'No se pudo convertir con seguridad; se conserva el original.' }
  } finally {
    bitmap?.close()
  }
}

function App() {
  const [mode, setMode] = useState<Mode>('send')
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [profile, setProfile] = useState<CompressionProfile>('compact')
  const [compressionInfo, setCompressionInfo] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [encoderReady, setEncoderReady] = useState(false)
  const [blockCount, setBlockCount] = useState(0)
  const [frameIndex, setFrameIndex] = useState(0)
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>('rapido')
  const [playing, setPlaying] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [sendError, setSendError] = useState('')
  const [scanActive, setScanActive] = useState(false)
  const [scanError, setScanError] = useState('')
  const [progress, setProgress] = useState(0)
  const [status, setStatus] = useState('Cuando estés listo, activa la cámara y apunta a la otra pantalla.')
  const [received, setReceived] = useState<Received | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const encoderRef = useRef<any>(null)
  const decoderRef = useRef<any>(null)
  const finishingRef = useRef(false)
  const compressionRequestRef = useRef(0)
  const receivedUrlRef = useRef<string | null>(null)
  const qrValue = encoderReady && encoderRef.current ? window.QRB.base45Encode(encoderRef.current.frame(frameIndex)) : ''

  useEffect(() => {
    if (!playing || !encoderReady) return
    const timer = window.setInterval(() => setFrameIndex(index => index + 1), SPEEDS[speed])
    return () => window.clearInterval(timer)
  }, [playing, encoderReady, speed])

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => () => {
    controlsRef.current?.stop()
    if (videoRef.current?.srcObject) (videoRef.current.srcObject as MediaStream).getTracks().forEach(track => track.stop())
    if (receivedUrlRef.current) URL.revokeObjectURL(receivedUrlRef.current)
  }, [])

  const clearEncoder = () => {
    encoderRef.current = null
    setEncoderReady(false)
    setBlockCount(0)
    setFrameIndex(0)
    setPlaying(false)
  }

  const optimizeSelection = async (picked: File, selectedProfile: CompressionProfile) => {
    const requestId = ++compressionRequestRef.current
    setPreparing(true)
    setSendError('')
    setCompressionInfo('Optimizando la imagen en este dispositivo…')
    setFile(picked)
    try {
      const result = await optimizeImageForTransfer(picked, selectedProfile)
      if (requestId !== compressionRequestRef.current) return
      setFile(result.file)
      setCompressionInfo(result.note)
    } catch {
      if (requestId === compressionRequestRef.current) {
        setFile(picked)
        setCompressionInfo('No se pudo comprimir; se conserva el original.')
      }
    } finally {
      if (requestId === compressionRequestRef.current) setPreparing(false)
    }
  }

  const acceptFile = (picked: File | undefined) => {
    if (!picked) return
    compressionRequestRef.current++
    clearEncoder()
    setSendError('')
    if (!picked.type.startsWith('image/')) {
      setSourceFile(null); setFile(null); setCompressionInfo('')
      setSendError('Elige un archivo de imagen.')
      return
    }
    if (picked.size > MAX_BYTES) {
      setSourceFile(null); setFile(null); setCompressionInfo('')
      setSendError(`El máximo antes de comprimir es ${prettySize(MAX_BYTES)}.`)
      return
    }
    setSourceFile(picked)
    void optimizeSelection(picked, profile)
  }

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    acceptFile(picked)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    acceptFile(event.dataTransfer.files?.[0])
  }

  const chooseProfile = (next: CompressionProfile) => {
    setProfile(next)
    if (sourceFile) void optimizeSelection(sourceFile, next)
  }

  const resetSend = () => {
    compressionRequestRef.current++
    setSourceFile(null)
    setFile(null)
    setCompressionInfo('')
    setPreparing(false)
    clearEncoder()
    setSendError('')
  }

  const prepare = async () => {
    if (!file) return
    setPreparing(true)
    setSendError('')
    try {
      if (!window.QRB) throw new Error('No se pudo cargar el codificador QR. Recarga QRayo.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      const container = window.QRB.packContainer({ n: file.name, t: file.type || 'application/octet-stream', s: file.size, h: hash }, bytes)
      const session = crypto.getRandomValues(new Uint16Array(1))[0]
      encoderRef.current = new window.QRB.FountainEncoder(container, BLOCK_SIZE, session)
      setBlockCount(encoderRef.current.k)
      setFrameIndex(0)
      setEncoderReady(true)
      setPlaying(true)
    } catch (error) {
      clearEncoder()
      setSendError(error instanceof Error ? error.message : 'No se pudo preparar la secuencia.')
    } finally {
      setPreparing(false)
    }
  }

  const stopScanner = () => {
    controlsRef.current?.stop()
    controlsRef.current = null
    if (videoRef.current?.srcObject) (videoRef.current.srcObject as MediaStream).getTracks().forEach(track => track.stop())
    setScanActive(false)
  }

  const resetReceive = () => {
    stopScanner()
    decoderRef.current = new window.QRB.FountainDecoder()
    finishingRef.current = false
    setProgress(0)
    if (receivedUrlRef.current) URL.revokeObjectURL(receivedUrlRef.current)
    receivedUrlRef.current = null
    setReceived(null)
    setScanError('')
    setStatus('Cuando estés listo, activa la cámara y apunta a la otra pantalla.')
  }

  const finish = async () => {
    if (finishingRef.current) return
    finishingRef.current = true
    try {
      const container = decoderRef.current?.getContainer()
      if (!container) throw new Error('Aún faltan fragmentos. Mantén el QR en cámara.')
      const parsed = window.QRB.parseContainer(container)
      if (!parsed) throw new Error('La transferencia llegó incompleta. Inténtalo de nuevo.')
      const meta = parsed.meta || {}
      const bytes: Uint8Array = parsed.data
      if (meta.h) {
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        if (hash !== meta.h) throw new Error('La verificación no coincidió; el archivo no se guardó.')
      }
      const blob = new Blob([bytes], { type: meta.t || 'application/octet-stream' })
      const rawName = typeof meta.n === 'string' ? meta.n : 'imagen-recibida'
      const name = rawName.replace(/[\\/\0]/g, '_')
      const url = URL.createObjectURL(blob)
      receivedUrlRef.current = url
      setReceived({ name, size: bytes.byteLength, url })
      setProgress(100)
      setStatus('Imagen recibida y verificada.')
      stopScanner()
    } catch (error) {
      finishingRef.current = false
      setScanError(error instanceof Error ? error.message : 'No se pudo reconstruir la imagen.')
    }
  }

  const handleScanText = async (text: string) => {
    if (finishingRef.current || !window.QRB || !decoderRef.current) return
    try {
      const bytes = window.QRB.base45Decode(text)
      if (!bytes) return
      const frame = window.QRB.unpackFrame(bytes)
      if (!frame || (frame.flags & window.QRB.FLAG_CALIBRATION)) return
      const result = decoderRef.current.addFrame(frame)
      if (result === 'new-session') setStatus('QRayo encontró una transferencia. Reuniendo fragmentos…')
      if (result === 'progress' || result === 'new-session' || result === 'done') {
        const decoder = decoderRef.current
        const pct = decoder.k ? Math.floor(decoder.solvedCount / decoder.k * 100) : 0
        setProgress(Math.min(99, pct))
        setStatus(`Reconstruyendo imagen · ${decoder.solvedCount} de ${decoder.k} fragmentos`)
      }
      if (result === 'done') await finish()
    } catch {
      // Un fotograma borroso se descarta; los siguientes fragmentos recuperan la transmisión.
    }
  }

  const startScanner = async () => {
    setScanError('')
    setStatus('Solicitando acceso a la cámara…')
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('La cámara necesita HTTPS o localhost. Abre la versión publicada o instalada de QRayo.')
      }
      decoderRef.current = new window.QRB.FountainDecoder()
      finishingRef.current = false
      const reader = new BrowserMultiFormatReader()
      const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current!, result => {
        if (result) void handleScanText(result.getText())
      })
      controlsRef.current = controls
      setScanActive(true)
      setStatus('Cámara activa. Mantén el código dentro del marco.')
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'No se pudo iniciar la cámara.')
      setStatus('La cámara está detenida.')
    }
  }

  const estimateSeconds = Math.ceil(blockCount * SPEEDS[speed] / 1000)
  const formattedEstimate = estimateSeconds < 60 ? `~${estimateSeconds} s` : `~${Math.ceil(estimateSeconds / 60)} min`

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#inicio" aria-label="QRayo, inicio">
        <span className="brand-symbol" aria-hidden="true"><i /><i /><i /><b>Q</b></span>
        <span className="brand-name">QRAYO<span className="brand-dot">.</span></span>
      </a>
      <div className="topbar-right"><span className="offline-indicator"><i /> TRANSFERENCIA ÓPTICA</span><span className="topbar-divider" /><span className="build-label">OPEN SOURCE</span></div>
    </header>

    <main className="main-wrap" id="inicio">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><span>IMAGEN A IMAGEN</span><span className="eyebrow-line" /><span>SIN RED</span></div>
          <h1>Pasa la imagen.<br /><span>No la conexión.</span></h1>
          <p>QRayo mueve imágenes de una pantalla a otra con una secuencia de códigos QR. Sin Wi-Fi, nube ni cuenta.</p>
        </div>
        <div className="hero-stamp" aria-hidden="true"><span>LOCAL</span><strong>QR</strong><span>→ LUZ →</span></div>
      </section>

      <section className="transfer-shell" aria-label="Transferencia de imágenes">
        <nav className="mode-tabs" aria-label="Elegir modo">
          <button className={mode === 'send' ? 'mode-tab active' : 'mode-tab'} onClick={() => setMode('send')}><span className="tab-index">01</span> Enviar <span className="tab-tail">MOSTRAR QR</span></button>
          <button className={mode === 'receive' ? 'mode-tab active' : 'mode-tab'} onClick={() => setMode('receive')}><span className="tab-index">02</span> Recibir <span className="tab-tail">USAR CÁMARA</span></button>
          <span className="tab-endnote">UN DISPOSITIVO EN CADA LADO</span>
        </nav>

        {mode === 'send' ? <section className="panel send-panel">
          <div className="panel-heading"><div><span className="section-kicker">SALIDA / 01</span><h2>Prepara tu imagen</h2><p>Elige el nivel de compresión y deja que QRayo prepare los fragmentos.</p></div><span className="panel-counter">A → B</span></div>
          <div className="send-grid">
            <div className="send-controls">
              <div className={`drop-zone ${dragging ? 'is-dragging' : ''} ${file ? 'has-file' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={handleDrop}>
                <input ref={inputRef} type="file" accept="image/*" onChange={chooseFile} hidden />
                {file && previewUrl ? <div className="selected-file">
                  <div className="file-thumb"><img src={previewUrl} alt="Vista previa de la imagen elegida" /></div>
                  <div className="file-copy"><span className="file-overline">IMAGEN LISTA</span><strong title={file.name}>{file.name}</strong><span>{prettySize(file.size)} {file.type ? `· ${file.type.replace('image/', '').toUpperCase()}` : ''}</span></div>
                  <button className="icon-button remove-file" onClick={resetSend} aria-label="Quitar imagen"><X size={16} /></button>
                </div> : <div className="drop-empty"><span className="upload-mark"><ImagePlus size={20} /></span><div><strong>Suelta una imagen aquí</strong><span>o busca un archivo en tu dispositivo</span></div><button className="outline-button" onClick={() => inputRef.current?.click()}><Upload size={15} /> Elegir imagen</button></div>}
                {file && <button className="change-file-link" onClick={() => inputRef.current?.click()}><ImagePlus size={14} /> Cambiar imagen</button>}
              </div>

              <div className="compression-block">
                <div className="compression-heading"><div><span className="section-kicker">COMPRESIÓN LOCAL</span><strong>¿Qué tamaño buscas?</strong></div><span className="local-tag"><ShieldCheck size={13} /> SOLO EN ESTE DISPOSITIVO</span></div>
                <div className="profile-options" role="group" aria-label="Perfil de compresión">
                  {(Object.keys(PROFILES) as CompressionProfile[]).map(key => <button key={key} className={`profile-option ${profile === key ? 'selected' : ''}`} onClick={() => chooseProfile(key)} disabled={preparing}>
                    <strong>{PROFILES[key].label}</strong><span>{PROFILES[key].short}</span>
                  </button>)}
                </div>
                <div className="compression-result"><span className="result-pip" /><span>{preparing ? 'Optimizando con el procesador de imagen del navegador…' : compressionInfo || 'Se convertirá a WebP si queda más liviano. El original no se altera.'}</span></div>
                <p className="compression-footnote">“Muy ligera” reduce más el tamaño y también la resolución. GIF, SVG y WebP se conservan como están.</p>
              </div>
              {sendError && <div className="error-box" role="alert">{sendError}</div>}
              {file && <button className="primary-button prepare-button" onClick={() => void prepare()} disabled={preparing}>
                {preparing ? <LoaderCircle className="spin" size={17} /> : <Zap size={17} />}
                {preparing ? 'Preparando…' : encoderReady ? 'Volver a preparar QR' : 'Crear secuencia QR'}
              </button>}
            </div>

            <div className={`output-card ${encoderReady ? 'output-active' : ''}`}>
              <div className="output-topline"><span>VISTA DE ENVÍO</span><span className={encoderReady ? 'signal-state live' : 'signal-state'}><i /> {encoderReady ? (playing ? 'EMITIENDO' : 'EN PAUSA') : 'ESPERANDO'}</span></div>
              <div className="qr-stage">
                {encoderReady && qrValue ? <div className="qr-frame"><QRCodeSVG value={qrValue} size={248} level="L" marginSize={0} /></div>
                  : file && previewUrl ? <div className="image-stage"><img src={previewUrl} alt="Imagen que se enviará" /><span>VISTA PREVIA</span></div>
                    : <div className="empty-stage"><span className="empty-cross">+</span><strong>Tu secuencia<br />aparecerá aquí</strong><span>Primero carga una imagen</span></div>}
              </div>
              {encoderReady ? <div className="output-controls">
                <div className="sequence-stats"><div><span>FRAGMENTOS BASE</span><strong>{blockCount}</strong></div><div><span>PRIMERA PASADA</span><strong>{formattedEstimate}</strong></div></div>
                <div className="playback-row"><label className="speed-select">Ritmo <select value={speed} onChange={event => setSpeed(event.target.value as keyof typeof SPEEDS)}><option value="rapido">Rápido</option><option value="estable">Estable</option></select></label>
                  <button className="play-button" onClick={() => setPlaying(value => !value)}>{playing ? <Pause size={15} /> : <Play size={15} />}{playing ? 'Pausar' : 'Continuar'}</button>
                </div>
              </div> : <div className="stage-hint"><span>01</span><p>Al crear la secuencia, muestra esta pantalla a la cámara del otro dispositivo.</p></div>}
            </div>
          </div>
          <div className="privacy-strip"><ShieldCheck size={16} /><span>La imagen se procesa localmente y viaja dentro de los QR. No se sube a ningún servidor.</span></div>
        </section> : <section className="panel receive-panel">
          <div className="panel-heading"><div><span className="section-kicker">ENTRADA / 02</span><h2>Recibe una imagen</h2><p>Apunta la cámara hacia la secuencia QR de la pantalla emisora.</p></div><span className="panel-counter">B ← A</span></div>
          <div className="receive-grid">
            <div className={`camera-card ${scanActive ? 'camera-active' : ''}`}>
              <video ref={videoRef} muted playsInline autoPlay className={scanActive ? 'video-visible' : 'video-hidden'} />
              {!scanActive && !received && <div className="camera-placeholder"><span className="camera-icon"><Camera size={23} /></span><strong>La cámara se abre cuando tú quieras.</strong><span>Coloca el QR animado dentro del marco.</span><button className="primary-button camera-button" onClick={() => void startScanner()}><Camera size={16} /> Activar cámara</button></div>}
              {scanActive && <div className="scan-frame" aria-hidden="true"><i /><i /><i /><i /><span>QRAYO · ESCANEANDO</span></div>}
              {received && <div className="received-overlay"><span className="received-check"><Check size={22} /></span><strong>Imagen recibida</strong><span>Verificada y lista para guardar.</span></div>}
            </div>
            <div className="receive-side">
              <div className="receive-side-head"><span className="section-kicker">PROGRESO</span><span className={scanActive ? 'signal-state live' : 'signal-state'}><i /> {received ? 'COMPLETA' : scanActive ? 'CÁMARA ACTIVA' : 'EN ESPERA'}</span></div>
              <div className="progress-number">{progress}<small>%</small></div>
              <div className="progress-track"><i style={{ width: `${progress}%` }} /></div>
              <p className="receive-status">{status}</p>
              <div className="receive-tip"><span>CONSEJO</span><p>Mantén el teléfono firme, la pantalla brillante y ambos dispositivos a una distancia cómoda.</p></div>
              {scanError && <div className="error-box" role="alert">{scanError}</div>}
              {received ? <div className="receive-actions"><a className="primary-button download-button" href={received.url} download={received.name}><ArrowDownToLine size={16} /> Guardar imagen <small>{prettySize(received.size)}</small></a><button className="outline-button" onClick={resetReceive}><RotateCcw size={14} /> Recibir otra</button></div>
                : scanActive && <button className="outline-button stop-button" onClick={stopScanner}><X size={15} /> Detener cámara</button>}
            </div>
          </div>
          <div className="privacy-strip"><ShieldCheck size={16} /><span>El receptor reconstruye los fragmentos en el navegador y verifica el archivo antes de guardarlo.</span></div>
        </section>}
      </section>

      <section className="how-it-works"><div><span className="section-kicker">ASÍ DE SIMPLE</span><strong>Una pantalla envía.<br />La otra recibe.</strong></div><div className="how-step"><span>01</span><p>Elige una imagen y el nivel de compresión.</p></div><div className="how-step"><span>02</span><p>Deja que los QR pasen frente a la cámara.</p></div><div className="how-step"><span>03</span><p>Guarda la imagen cuando se complete.</p></div></section>

      <footer className="footer">
        <div className="footer-credit"><span className="footer-brand">QRAYO<span>.</span></span><span>Hecho con cuidado por <a href="https://instagram.com/grv.do" target="_blank" rel="noreferrer">@grv.do</a></span></div>
        <div className="social-links" aria-label="Redes sociales de @grv.do"><a href="https://instagram.com/grv.do" target="_blank" rel="noreferrer">Instagram</a><a href="https://facebook.com/grv.do" target="_blank" rel="noreferrer">Facebook</a><a href="https://www.tiktok.com/@grv.do" target="_blank" rel="noreferrer">TikTok</a></div>
        <div className="footer-meta"><span>MIT · CÓDIGO ABIERTO</span><span>NO CLOUD / NO RADIO / JUST LIGHT</span></div>
      </footer>
    </main>
  </div>
}

export default App
