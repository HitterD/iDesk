import React, { useEffect, useRef, useState } from 'react';
import { Maximize, Minimize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from 'lucide-react';
import { cachedDuration, rememberDuration } from './MediaThumb';
import { formatDuration } from './ticketMedia';

export const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const SEEK_STEP_S = 5;

interface MediaViewerVideoPlayerProps {
    src: string;
    name: string;
    /** Codec the browser cannot play (e.g. HEVC .mov on Windows): the viewer offers the download instead. */
    onError: () => void;
}

/** Space toggles play unless a control has focus, where Space already presses it. */
const isControlTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement && Boolean(target.closest('button, input, a, select, textarea'));

/**
 * Viewer video: play/pause, seek, time and length, speed, volume, picture-in-picture and full screen.
 * Only metadata loads up front; the file streams once playback starts.
 */
export const MediaViewerVideoPlayer: React.FC<MediaViewerVideoPlayerProps> = ({ src, name, onError }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const boxRef = useRef<HTMLDivElement>(null);
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(() => cachedDuration(src) ?? 0);
    const [buffered, setBuffered] = useState(0);
    const [rate, setRate] = useState<number>(1);
    const [volume, setVolume] = useState(1);
    const [muted, setMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const canPip = typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

    const togglePlay = () => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) void video.play()?.catch(() => undefined);
        else video.pause();
    };
    const seekTo = (seconds: number) => {
        const video = videoRef.current;
        if (video) video.currentTime = Math.max(0, Math.min(seconds, video.duration || seconds));
    };

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === ' ' && !isControlTarget(e.target)) togglePlay();
            else if (e.key === 'j' || e.key === 'J') seekTo((videoRef.current?.currentTime ?? 0) - SEEK_STEP_S);
            else if (e.key === 'l' || e.key === 'L') seekTo((videoRef.current?.currentTime ?? 0) + SEEK_STEP_S);
            else if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
            else return;
            e.preventDefault();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        const onChange = () => setIsFullscreen(document.fullscreenElement === boxRef.current);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.playbackRate = rate;
        video.volume = volume;
        video.muted = muted;
    }, [rate, volume, muted]);

    // Leaving the item (or the viewer) stops playback, also when it was moved to picture-in-picture.
    useEffect(() => () => {
        const video = videoRef.current;
        video?.pause();
        if (document.pictureInPictureElement === video) void document.exitPictureInPicture?.().catch(() => undefined);
    }, []);

    const toggleFullscreen = () => {
        if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
        else void boxRef.current?.requestFullscreen?.().catch(() => undefined);
    };
    const togglePip = () => {
        const video = videoRef.current;
        if (!video) return;
        if (document.pictureInPictureElement === video) void document.exitPictureInPicture().catch(() => undefined);
        else void video.requestPictureInPicture?.().catch(() => undefined);
    };
    const cycleRate = () => setRate((r) => PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(r as typeof PLAYBACK_RATES[number]) + 1) % PLAYBACK_RATES.length]);

    const progress = duration > 0 ? (time / duration) * 100 : 0;
    const silent = muted || volume === 0;

    return (
        <div ref={boxRef} className="mv-video" data-playing={playing || undefined}>
            <video
                ref={videoRef}
                src={src}
                preload="metadata"
                playsInline
                aria-label={`Video ${name}`}
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                    setDuration(e.currentTarget.duration);
                    rememberDuration(src, e.currentTarget.duration);
                }}
                onProgress={(e) => {
                    const v = e.currentTarget;
                    if (v.buffered.length && v.duration) setBuffered((v.buffered.end(v.buffered.length - 1) / v.duration) * 100);
                }}
                onError={onError}
            />
            <div className="mv-video-top">
                {canPip && (
                    <button type="button" onClick={togglePip} aria-label="Picture-in-Picture" title="Picture-in-Picture">
                        <PictureInPicture2 aria-hidden="true" />
                    </button>
                )}
            </div>
            {!playing && (
                <button type="button" className="mv-video-center" onClick={togglePlay} aria-label="Putar video">
                    <Play aria-hidden="true" />
                </button>
            )}
            <div className="mv-video-ctl">
                <button type="button" className="mv-vc" onClick={togglePlay} aria-label={playing ? 'Jeda' : 'Putar'} title={playing ? 'Jeda (Spasi)' : 'Putar (Spasi)'}>
                    {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                </button>
                <span className="mv-seek" style={{ '--mv-buf': `${buffered}%`, '--mv-fill': `${progress}%` } as React.CSSProperties}>
                    <input
                        type="range"
                        min={0}
                        max={duration || 0}
                        step={0.1}
                        value={Math.min(time, duration || 0)}
                        onChange={(e) => seekTo(Number(e.target.value))}
                        aria-label="Posisi video"
                        aria-valuetext={`${formatDuration(time)} dari ${formatDuration(duration)}`}
                    />
                </span>
                <span className="mv-vtime">{formatDuration(time) || '0:00'} / {formatDuration(duration) || '--:--'}</span>
                <button type="button" className="mv-speed" onClick={cycleRate} aria-label={`Kecepatan ${rate}x`} title="Kecepatan putar">{rate}x</button>
                <span className="mv-vol">
                    <button type="button" className="mv-vc" onClick={() => setMuted((m) => !m)} aria-label={silent ? 'Bunyikan' : 'Bisukan'} title={silent ? 'Bunyikan (M)' : 'Bisukan (M)'}>
                        {silent ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
                    </button>
                    <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={silent ? 0 : volume}
                        onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
                        aria-label="Volume"
                        style={{ '--mv-fill': `${(silent ? 0 : volume) * 100}%` } as React.CSSProperties}
                    />
                </span>
                <button type="button" className="mv-vc" onClick={toggleFullscreen} aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'} title="Layar penuh">
                    {isFullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
                </button>
            </div>
        </div>
    );
};
