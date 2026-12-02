// Renderer entry point: starts the pet app and exposes a small automation
// hook (window.__pet) that the tests and dev scripts drive.
import { PetApp } from './app/pet-app.js';
import { listMoveNames } from './moves/index.js';

const app = new PetApp(document);

window.__pet = {
    app,
    brain: app.brain,
    agent: app.agent,
    animator: app.animator,
    stage: app.stage,
    host: app.host,
    get avatar() {
        return app.avatar;
    },
    get motion() {
        return app.motions.danceInfo;
    },
    get clip() {
        return app.motions.clipInfo;
    },
    setModel: (spec, shouldAnnounce) => app.setModel(spec, shouldAnnounce),
    setMotion: (spec, shouldPlay) => app.motions.setDance(spec, shouldPlay),
    setIdleMotions: (specs) => app.motions.setIdleClips(specs),
    listMoves: () => listMoveNames(),
    openChat: () => app.chat.open(),
};

app.start();
