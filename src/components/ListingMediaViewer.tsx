import { useEffect, useRef } from "react";
export type ListingMedia = { kind: "image" | "video"; src: string; poster?: string };
export function ListingMediaViewer({media, title, active = true}: {media: ListingMedia; title: string; active?: boolean}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (active) { video.muted = true; void video.play().catch(() => { /* Native controls allow manual playback if autoplay is blocked. */ }); }
    else video.pause();
  }, [media.src, active]);
  if (media.kind === "image") return <img src={media.src} alt={title} className="h-full max-h-[75vh] w-full object-contain" width={600} height={600}/>;
  return <video ref={ref} key={media.src} src={media.src} poster={media.poster} autoPlay={active} muted loop playsInline controls preload="metadata" aria-label={title} className="block max-h-[75vh] w-full bg-black object-contain"/>;
}
