import jsQR from 'jsqr';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { QrCodeIcon, UploadIcon } from '../icons';
import { Button, Modal } from '../ui';

export interface AdminQrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (rawValue: string) => void;
}

export function AdminQrScannerModal({ open, onClose, onDetected }: AdminQrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);

  const stopTracksOnly = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    stopTracksOnly();
    setCameraActive(false);
    setCameraError(null);
    onClose();
  }, [onClose, stopTracksOnly]);

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let lastScanMs = 0;

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('المتصفح لا يدعم تشغيل الكاميرا مباشرة. يمكنك رفع صورة رمز QR أدناه.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        setCameraError(null);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraActive(true);
        }

        const scanFrame = (timestamp: number) => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;

          if (
            video &&
            canvas &&
            video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA &&
            timestamp - lastScanMs >= 110
          ) {
            lastScanMs = timestamp;
            const width = video.videoWidth;
            const height = video.videoHeight;

            if (width > 0 && height > 0) {
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, width, height);
                const imgData = ctx.getImageData(0, 0, width, height);
                const result = jsQR(imgData.data, width, height, {
                  inversionAttempts: 'dontInvert',
                });
                if (result?.data) {
                  stopTracksOnly();
                  setCameraActive(false);
                  onDetected(result.data.trim());
                  onClose();
                  return;
                }
              }
            }
          }

          rafId = window.requestAnimationFrame(scanFrame);
        };

        rafId = window.requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraError(
            'تعذر فتح الكاميرا (قد تكون الصلاحية مرفوضة). يمكنك التقاط صورة للرمز أو رفعه أدناه.',
          );
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      stopTracksOnly();
    };
  }, [open, onClose, onDetected, stopTracksOnly]);

  const handleImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setCameraError('تعذر تحليل الصورة.');
        return;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth',
      });

      if (!decoded?.data) {
        setCameraError('لم يتم العثور على رمز QR واضح في هذه الصورة.');
        return;
      }

      stopTracksOnly();
      setCameraActive(false);
      onDetected(decoded.data.trim());
      handleClose();
    } catch {
      setCameraError('تعذر قراءة ملف الصورة. جرب صورة أوضح للرمز.');
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="مسح رمز QR للطلب"
      description="وجّه الكاميرا نحو رمز الاستلام الخاص بالطليعة أو ارفع صورة للرمز."
      className="max-w-md"
      footer={
        <Button variant="outline" size="sm" onClick={handleClose}>
          إغلاق
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-wood-hairline)] bg-[var(--color-wood-dark)]">
          <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          {cameraActive && (
            <div className="pointer-events-none absolute inset-6 rounded-[var(--radius-md)] border-2 border-dashed border-[var(--color-brass)]/80" />
          )}
          {!cameraActive && !cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-[var(--color-cream)]">
              <QrCodeIcon size={28} />
              <span>جارٍ تشغيل الكاميرا...</span>
            </div>
          )}
        </div>

        {cameraError && (
          <p
            role="status"
            className="rounded-[var(--radius-md)] border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] px-3 py-2 text-xs font-medium text-[var(--color-warning)]"
          >
            {cameraError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 py-2.5">
          <span className="text-xs text-[var(--text-secondary)]">بديل الكاميرا (صورة QR):</span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleImageUpload(e)}
            className="hidden"
          />
          <Button
            variant="secondary"
            size="sm"
            icon={<UploadIcon size={15} />}
            onClick={() => fileInputRef.current?.click()}
          >
            رفع / التقاط صورة
          </Button>
        </div>
      </div>
    </Modal>
  );
}
