import { useEffect, useState } from "react";
import { getAsset } from "../../lib/store";

interface BlobImageProps {
  assetId?: string;
  blob?: Blob | null;
  alt: string;
  className?: string;
}

export function BlobImage({ assetId, blob, alt, className = "" }: BlobImageProps) {
  const [url, setUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    let createdUrl = "";

    async function load() {
      let targetBlob = blob ?? null;
      if (!targetBlob && assetId) {
        const stored = await getAsset(assetId);
        targetBlob = stored?.blob ?? null;
      }
      if (!active || !targetBlob) {
        setUrl("");
        return;
      }
      createdUrl = URL.createObjectURL(targetBlob);
      setUrl(createdUrl);
    }

    load();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [assetId, blob]);

  if (!url) {
    return (
      <div
        className={`flex items-center justify-center bg-[#0D1016] text-xs text-zinc-500 ${className}`}
      >
        Belum ada gambar
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}

interface BlobAudioProps {
  assetId?: string;
  blob?: Blob | null;
  className?: string;
}

export function BlobAudio({ assetId, blob, className = "" }: BlobAudioProps) {
  const [url, setUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    let createdUrl = "";

    async function load() {
      let targetBlob = blob ?? null;
      if (!targetBlob && assetId) {
        const stored = await getAsset(assetId);
        targetBlob = stored?.blob ?? null;
      }
      if (!active || !targetBlob) {
        setUrl("");
        return;
      }
      createdUrl = URL.createObjectURL(targetBlob);
      setUrl(createdUrl);
    }

    load();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [assetId, blob]);

  if (!url) return null;
  return <audio controls src={url} className={`h-9 w-full ${className}`} />;
}

interface BlobVideoProps {
  assetId?: string;
  blob?: Blob | null;
  className?: string;
}

export function BlobVideo({ assetId, blob, className = "" }: BlobVideoProps) {
  const [url, setUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    let createdUrl = "";

    async function load() {
      let targetBlob = blob ?? null;
      if (!targetBlob && assetId) {
        const stored = await getAsset(assetId);
        targetBlob = stored?.blob ?? null;
      }
      if (!active || !targetBlob) {
        setUrl("");
        return;
      }
      createdUrl = URL.createObjectURL(targetBlob);
      setUrl(createdUrl);
    }

    load();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [assetId, blob]);

  if (!url) {
    return (
      <div
        className={`flex items-center justify-center bg-[#0D1016] text-xs text-zinc-500 ${className}`}
      >
        Memuat video...
      </div>
    );
  }
  return <video controls playsInline src={url} className={className} />;
}
