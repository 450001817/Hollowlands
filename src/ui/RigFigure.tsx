// A Soul Mage that moves: the rig drawn live on a canvas, breathing at rest and playing reactions on cue.
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Look } from '../campaign/profile';
import { Animator, OUT_H, OUT_W, type PoseName } from '../rig/rig';
import { drawLook, useKitReady } from './character';

export interface RigFigureHandle { play: (pose: PoseName, holdMs?: number) => void }

export const RigFigure = forwardRef<RigFigureHandle, { look: Look; soul?: boolean; className?: string; title?: string }>(
  function RigFigure({ look, soul = false, className = '', title }, ref) {
    useKitReady();
    const canvas = useRef<HTMLCanvasElement>(null);
    const anim = useRef(new Animator());
    const props = useRef({ look, soul });
    props.current = { look, soul };
    useImperativeHandle(ref, () => ({ play: (pose, holdMs) => anim.current.play(pose, holdMs) }), []);
    useEffect(() => {
      const ctx = canvas.current!.getContext('2d', { willReadFrequently: true })!;
      let raf = 0, lastKey = '';
      const frame = (now: number) => {
        // Redraw only when the pose or the look has changed (the pose steps ~12 times a second).
        const pose = anim.current.at(now);
        const key = JSON.stringify([pose, props.current]);
        if (key !== lastKey && drawLook(ctx, props.current.look, pose, props.current.soul)) lastKey = key;
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      return () => cancelAnimationFrame(raf);
    }, []);
    return <canvas ref={canvas} className={`rig-figure ${className}`} width={OUT_W} height={OUT_H} role="img" aria-label={title} />;
  },
);
