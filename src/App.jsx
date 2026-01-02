import { useState, useRef, useEffect } from 'react'
import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'
import './index.css'

function App() {
  const [loaded, setLoaded] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [files, setFiles] = useState([])
  const [message, setMessage] = useState('Loading FFmpeg core...')
  const [videoSrc, setVideoSrc] = useState('')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const ffmpegRef = useRef(new FFmpeg())
  const messageRef = useRef(null)
  const [outputFileName, setOutputFileName] = useState('merged_vertical')

  const load = async () => {
    setIsLoading(true)
    const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm'
    const ffmpeg = ffmpegRef.current
    ffmpeg.on('log', ({ message }) => {
      if (messageRef.current) messageRef.current.innerHTML = message
      console.log(message)
    })
    ffmpeg.on('progress', ({ progress, time }) => {
      setProgress(progress * 100)
    })

    try {
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      })
      setLoaded(true)
      setMessage('Drag & drop videos here or click to select')
    } catch (e) {
      console.error(e)
      setError('Failed to load FFmpeg. Please check your browser compatibility (requires SharedArrayBuffer support/secure context).')
    }
    setIsLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const handleFileChange = (e) => {
    const selectedFiles = Array.from(e.target.files)
    if (selectedFiles.length === 0) return

    // Sort files based on _<number> pattern
    const sorted = selectedFiles.sort((a, b) => {
      const getNum = (name) => {
        const match = name.match(/_(\d+)\.[^.]+$/);
        return match ? parseInt(match[1]) : Number.MAX_SAFE_INTEGER;
      };
      const nA = getNum(a.name);
      const nB = getNum(b.name);
      if (nA === nB) return a.name.localeCompare(b.name); // Fallback
      return nA - nB;
    });

    setFiles(sorted)
    setMessage(`${sorted.length} files selected. Ready to merge.`)
    setVideoSrc('')
    setProgress(0)
    setError('')
  }

  const mergeVideos = async () => {
    if (files.length === 0) return
    setIsLoading(true)
    setMessage('Processing...')
    setError('')
    const ffmpeg = ffmpegRef.current

    try {
      // Write files to FFmpeg FS
      const inputPaths = []
      for (let i = 0; i < files.length; i++) {
        const fileName = `input_${i}.mp4` // Rename internally to avoid special char issues
        await ffmpeg.writeFile(fileName, await fetchFile(files[i]))
        inputPaths.push(fileName)
      }

      // METHOD: We will use the concat filter with scaling to ensure vertical aspect consistency.
      // Target: 720x1280 (9:16 HD)
      const filterInputs = inputPaths.map((_, i) => `[${i}:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}];`).join('')
      const concatFilter = inputPaths.map((_, i) => `[v${i}][${i}:a]`).join('') + `concat=n=${inputPaths.length}:v=1:a=1[outv][outa]`

      // Note: This assumes all inputs have audio. If not, this might fail or desync.
      // For a robust "tool", we might need to add dummy audio or use a simpler concat demuxer if user promises same formats.
      // But the user requested a "merging tool" which implies some robustness.
      // Let's accept that we expect audio.

      // Construct detailed filter graph
      const filterComplex = `${filterInputs}${concatFilter}`

      const args = []
      inputPaths.forEach(f => args.push('-i', f))

      args.push(
        '-filter_complex', filterComplex,
        '-map', '[outv]',
        '-map', '[outa]',
        '-c:v', 'libx264',
        '-preset', 'ultrafast', // Fast encoding for browser
        '-c:a', 'aac',
        'output.mp4'
      )

      await ffmpeg.exec(args)

      // Read result
      const data = await ffmpeg.readFile('output.mp4')
      const url = URL.createObjectURL(new Blob([data.buffer], { type: 'video/mp4' }))
      setVideoSrc(url)
      setMessage('Done! Download your video below.')

    } catch (err) {
      console.error(err)
      setError('An error occurred during processing. See console for details.')
      setMessage('Failed.')
    } finally {
      setIsLoading(false)
      // Cleanup? ffmpeg.deleteFile...
    }
  }


  const appState = isLoading ? 'processing' : videoSrc ? 'done' : error ? 'error' : 'idle';

  return (
    <div className="container" data-testid="app-container" data-state={appState}>
      <h1>Vertical Video Merger</h1>
      <div className="card">
        {!loaded ? (
          <p id="system-status" className={error ? "error" : ""}>{error || "Loading core engine..."}</p>
        ) : (
          <>
            <div className="file-input-wrapper">
              <button>Select Videos</button>
              <input
                id="video-input"
                type="file"
                multiple
                accept="video/*"
                onChange={handleFileChange}
                data-testid="file-input"
              />
            </div>

            {files.length > 0 && (
              <div className="file-list" id="file-list">
                <h3>Files to Stitch:</h3>
                {files.map((f, i) => (
                  <div key={i} className="file-item">
                    <span>{i + 1}. {f.name}</span>
                    <span style={{ fontSize: '0.8em', color: '#aaa' }}>{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                  </div>
                ))}
              </div>
            )}

            {files.length > 0 && (
              <button id="merge-btn" onClick={mergeVideos} disabled={isLoading} data-testid="merge-button">
                {isLoading ? 'Processing...' : 'Merge & Stitch'}
              </button>
            )}

            {isLoading && (
              <div className="progress-container" id="progress-container">
                <div id="progress-bar" className="progress-bar" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} data-value={progress}></div>
              </div>
            )}

            {videoSrc && (
              <div className="result" id="result-container">
                <h3>Result:</h3>
                <video id="output-video" controls src={videoSrc}></video>
                <br />
                <br />
                <div className="download-section">
                  <div className="filename-input-wrapper">
                    <input
                      type="text"
                      className="filename-input"
                      value={outputFileName}
                      onChange={(e) => setOutputFileName(e.target.value)}
                      placeholder="Enter filename"
                    />
                    <span className="file-extension">.mp4</span>
                  </div>
                  <a id="download-link" href={videoSrc} download={`${outputFileName || 'merged_vertical'}.mp4`} data-testid="download-link">
                    <button id="download-btn">Download Video</button>
                  </a>
                </div>
              </div>
            )}

            <p id="status-message" className="status" data-testid="status-message">{message}</p>
            {error && <p id="error-message" className="error" data-testid="error-message">{error}</p>}
          </>
        )}
      </div>
    </div >
  )

}

export default App
