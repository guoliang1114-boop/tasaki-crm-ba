import { useEffect, useRef, useState } from 'react';
import { Feedback, Section } from './ui';

function cameraMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return '摄像头权限未开启，请在浏览器或企业微信的权限设置中允许访问后重试。';
    }
    if (error.name === 'NotFoundError') return '未找到摄像头，请在有摄像头的手机上扫码。';
    if (error.name === 'NotReadableError') return '摄像头正在被占用，请关闭其他使用摄像头的应用后重试。';
  }
  return '无法启动摄像头，请关闭扫码并重试。';
}

export function QrScanner({ onRead, onClose, title = '对准客户签到二维码' }: {
  onRead: (token: string) => void; onClose: () => void; title?: string;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  const read = useRef(onRead);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { read.current = onRead; }, [onRead]);

  useEffect(() => {
    const video = preview.current;
    if (!video) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('摄像头需要 HTTPS 和支持扫码的浏览器。');
      return;
    }
    let active = true;
    let stream: MediaStream | undefined;
    let timer = 0;
    function stop() {
      active = false;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video && video.srcObject === stream) video.srcObject = null;
    }

    async function start() {
      if (!video) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 } },
          audio: false,
        });
        if (!active) { stop(); return; }
        video.srcObject = stream;
        const { default: decode } = await import('jsqr');
        if (!active) return;
        await video.play();
        if (!active) return;
        setReady(true);
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Canvas unavailable');

        function scan() {
          if (!active || !video || !context) return;
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
            const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const frame = context.getImageData(0, 0, canvas.width, canvas.height);
            const token = decode(frame.data, frame.width, frame.height)?.data.trim();
            if (token) {
              stop();
              read.current(token);
              return;
            }
          }
          timer = window.setTimeout(scan, 140);
        }
        scan();
      } catch (failure) {
        if (active) {
          stop();
          setError(cameraMessage(failure));
        }
      }
    }

    timer = window.setTimeout(() => void start(), 0);
    return stop;
  }, []);

  return <Section title={title} action={<button type="button" className="text-button" onClick={onClose}>关闭</button>}>
    <video ref={preview} className="qr-preview" muted playsInline autoPlay hidden={Boolean(error)} aria-label="摄像头预览" />
    {error ? <Feedback error>{error}</Feedback> : !ready && <Feedback>正在打开摄像头…</Feedback>}
  </Section>;
}
