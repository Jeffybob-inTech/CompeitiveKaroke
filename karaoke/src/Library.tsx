import { useEffect, useRef, useState } from 'react';
import { UploadCloud, Music2, Check, Plus, X } from 'lucide-react';
import { Upload } from 'tus-js-client';
import { api, pathFor, uuid, time, message, type Channel, type Song } from './room';
type Ticket = {
  ready?: boolean;
  url: string;
  token: string;
  bucket: string;
  path: string;
  tus: string;
};
function sendFile(
  file: File,
  t: Ticket,
  progress: (value: number) => void,
  signal: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancelled = () => reject(new Error('Upload paused. Retry to continue.'));
    if (signal.aborted) {
      cancelled();
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      const job = new Upload(file, {
        endpoint: t.tus,
        chunkSize: 6 * 1024 * 1024,
        uploadDataDuringCreation: true,
        headers: { 'x-signature': t.token },
        metadata: {
          bucketName: t.bucket,
          objectName: t.path,
          contentType: 'video/mp4',
          cacheControl: '3600',
        },
        retryDelays: [0, 1000, 3000, 5000],
        removeFingerprintOnSuccess: true,
        fingerprint: async () => 'king-mic/' + t.bucket + '/' + t.path,
        onProgress: (sent, total) => progress(sent / total),
        onSuccess: () => resolve(),
        onError: () =>
          reject(
            Error(
              'Storage interrupted the upload. Check the project size limit or retry to resume.'
            )
          ),
      });
      signal.addEventListener(
        'abort',
        () => {
          void job.abort(false);
          cancelled();
        },
        { once: true }
      );
      job
        .findPreviousUploads()
        .then((previous) => {
          if (signal.aborted) return;
          if (previous[0]) job.resumeFromPreviousUpload(previous[0]);
          job.start();
        })
        .catch(reject);
    } else {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', t.url);
      xhr.setRequestHeader('Content-Type', 'video/mp4');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) progress(e.loaded / e.total);
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(
              Error(
                'Storage declined the video (' +
                  xhr.status +
                  '). Check the project limit and retry.'
              )
            );
      xhr.onerror = () => reject(Error('Connection interrupted. Retry this video.'));
      xhr.onabort = cancelled;
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(file);
    }
  });
}
export function Library({
  ch,
  act,
  busy,
}: {
  ch: Channel;
  act: (type: string, p?: Record<string, unknown>) => Promise<void>;
  busy: boolean;
}) {
  const [saved, setSaved] = useState<{ path: string; title: string; duration_ms: number }[]>([]);
  const [items, setItems] = useState<Song[]>([]),
    [limit, setLimit] = useState(0),
    [refresh, setRefresh] = useState(0);
  const [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState(''),
    [title, setTitle] = useState(''),
    [duration, setDuration] = useState(0);
  const [stage, setStage] = useState(''),
    [progress, setProgress] = useState(0),
    [error, setError] = useState(''),
    [listError, setListError] = useState('');
  const controller = useRef<AbortController | null>(null),
    input = useRef<HTMLInputElement>(null);
  const send = (tail: string, body?: unknown) => api(pathFor(ch.code, tail), ch.auth, body);
  useEffect(() => {
    let active = true;
    api<{ items: Song[]; limit: number }>(pathFor(ch.code, 'library'), ch.auth)
      .then(async (d) => {
        const persistent = await api<{
          items: { path: string; title: string; duration_ms: number }[];
        }>(pathFor(ch.code, 'saved'), ch.auth);
        if (active) setSaved(persistent.items);
        if (active) {
          setItems(d.items);
          setLimit(d.limit);
          setListError('');
        }
      })
      .catch((e) => {
        if (active) setListError(message(e));
      });
    return () => {
      active = false;
    };
  }, [ch.code, ch.auth.token, ch.libraryVersion, refresh]);
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => () => controller.current?.abort(), []);
  function pick(f?: File) {
    if (!f || stage) return;
    setError('');
    setDuration(0);
    setFile(null);
    if (
      !/\.mp4$/i.test(f.name) ||
      (f.type && f.type !== 'video/mp4') ||
      !document.createElement('video').canPlayType('video/mp4')
    ) {
      setError('Choose a playable MP4 with H.264 video and AAC audio.');
      return;
    }
    if (!limit || f.size <= 0 || f.size > limit) {
      setError('Choose a video inside the room upload limit.');
      return;
    }
    setTitle(f.name.replace(/\.mp4$/i, ''));
    setProgress(0);
    setFile(f);
  }
  async function upload() {
    if (!file || !duration || stage) return;
    const cache =
      'king-mic.upload.' +
      JSON.stringify([ch.code, file.name, file.size, file.lastModified, title.trim()]);
    const id = localStorage.getItem(cache) || uuid();
    localStorage.setItem(cache, id);
    const ctrl = new AbortController();
    controller.current = ctrl;
    setStage('Preparing');
    setError('');
    setProgress(0);
    const complete = () => send('uploads/' + id + '/complete', {});
    try {
      const ticket = (await send('uploads', {
        id,
        title: title.trim(),
        filename: file.name,
        mime: file.type,
        bytes: file.size,
      })) as Ticket;
      if (ctrl.signal.aborted) throw Error('Upload paused. Retry to continue.');
      if (!ticket.ready) {
        setStage('Uploading');
        try {
          await sendFile(file, ticket, setProgress, ctrl.signal);
        } catch (e) {
          if (ctrl.signal.aborted) throw e;
          // Storage may have committed the object before the connection dropped.
          try {
            await complete();
          } catch {
            throw e;
          }
        }
        setStage('Verifying');
        setProgress(1);
        await complete();
      }
      setFile(null);
      localStorage.removeItem(cache);
      setRefresh((n) => n + 1);
    } catch (e) {
      setError(message(e));
      if ((e as { status?: number }).status === 422) localStorage.removeItem(cache);
    } finally {
      setStage('');
      controller.current = null;
    }
  }
  return (
    <section className="card">
      <div className="section-title">
        <Music2 />
        <h2>Song library</h2>
      </div>
      {saved
        .filter(
          (s) =>
            !items.some((item) => (item as Song & { storagePath?: string }).storagePath === s.path)
        )
        .map((s) => (
          <div className="song-row" key={s.path}>
            <Music2 size={19} />
            <div className="grow">
              <strong>{s.title}</strong>
              <small>{time(s.duration_ms)} · Saved library</small>
            </div>
            <button
              disabled={busy}
              onClick={async () => {
                setError('');
                try {
                  const item = (await send('saved/import', { path: s.path })) as Song;
                  setRefresh((n) => n + 1);
                  await act('choose', { mediaId: item.id });
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              Use song
            </button>
          </div>
        ))}
      {items.map((s) => (
        <div className="song-row" key={s.id}>
          <span className="song-icon">
            <Music2 size={19} />
          </span>
          <div className="grow">
            <strong>{s.title}</strong>
            <small>{time(s.duration)} · Ready</small>
          </div>
          <button
            className={s.id === ch.data?.room.song?.id ? 'chip chosen' : 'chip'}
            disabled={busy || s.id === ch.data?.room.song?.id}
            onClick={() => void act('choose', { mediaId: s.id })}
          >
            {s.id === ch.data?.room.song?.id ? (
              <>
                <Check size={14} /> Selected
              </>
            ) : (
              'Select'
            )}
          </button>
        </div>
      ))}
      {listError && (
        <p role="alert">
          {listError} <button onClick={() => setRefresh((n) => n + 1)}>Retry library</button>
        </p>
      )}
      {!file && (
        <button
          className="dropzone"
          disabled={!limit}
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pick(e.dataTransfer.files[0]);
          }}
        >
          <UploadCloud />
          <strong>Choose or drop a video</strong>
          <small>
            MP4 · H.264 / AAC{limit ? ' · Up to ' + (limit / 1000000).toFixed(0) + ' MB' : ''}
          </small>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="video/mp4,.mp4"
        className="sr-only"
        aria-label="Choose video file"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {file && (
        <div className="upload-preview">
          <video
            src={preview || undefined}
            key={preview}
            muted
            playsInline
            controls
            preload="auto"
            onLoadedData={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d >= 1 && d <= 3600) setDuration(d);
              else setError('Choose a video from one second to one hour long.');
            }}
            onError={() => {
              setDuration(0);
              setError('This browser cannot decode the selected video. Export as H.264/AAC MP4.');
            }}
          />
          <small>
            {file.name} · {(file.size / 1000000).toFixed(1)} MB ·{' '}
            {duration ? time(duration * 1000) : 'Checking video…'}
          </small>
          <label>
            Display title
            <input
              value={title}
              disabled={Boolean(stage)}
              maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {stage && (
            <div role="status">
              <small>
                {stage} · {Math.round(progress * 100)}%
              </small>
              <progress max={1} value={progress} />
            </div>
          )}
          <div className="button-row">
            <button
              className="primary"
              disabled={!duration || !!stage || !ch.online}
              onClick={upload}
            >
              <Plus />
              {error ? 'Retry upload' : 'Upload video'}
            </button>
            {stage ? (
              <button disabled={stage === 'Verifying'} onClick={() => controller.current?.abort()}>
                Cancel upload
              </button>
            ) : (
              <button
                aria-label="Discard selected file"
                onClick={() => {
                  setFile(null);
                  setError('');
                }}
              >
                <X />
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
