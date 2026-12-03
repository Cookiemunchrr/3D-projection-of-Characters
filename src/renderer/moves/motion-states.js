// States in which a .vmd motion plays over the procedural pose (see
// app/motion-director.js). Underneath she stands idle, so a model that cannot
// play the motion, or the first instant before it is ready, still looks right.
// Their real length is the motion's; the duration here is only a fallback.
import { defineMove } from './registry.js';

// a dance picked from the menu (or now and then on her own)
defineMove({ name: 'dance', animation: 'idle', duration: [30, 30] });

// an idle clip from the motion library (motions/idle)
defineMove({ name: 'clip', animation: 'idle', duration: [10, 10] });
