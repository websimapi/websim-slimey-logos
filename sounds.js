const audioContext = new (window.AudioContext || window.webkitAudioContext)();

const soundEffects = {
    splat: { url: './splat.mp3', buffer: null },
    grab: { url: './grab.mp3', buffer: null },
    release: { url: './release.mp3', buffer: null },
    place_bomb: { url: './place_bomb.mp3', buffer: null },
    explosion: { url: './explosion.mp3', buffer: null },
    bomb_tick: { url: './bomb_tick.mp3', buffer: null },
};

async function loadSound(name, url) {
    try {
        const response = await fetch(url);
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        soundEffects[name].buffer = audioBuffer;
    } catch (error) {
        console.error(`Failed to load sound: ${name}`, error);
    }
}

Object.entries(soundEffects).forEach(([name, { url }]) => {
    loadSound(name, url);
});

export class SoundManager {
    constructor() {
        // A small gain node to prevent clipping
        this.masterGain = audioContext.createGain();
        this.masterGain.gain.value = 0.8;
        this.masterGain.connect(audioContext.destination);
    }

    play(name, volume = 1) {
        if (audioContext.state === 'suspended') {
            audioContext.resume();
        }

        const sound = soundEffects[name];
        if (!sound || !sound.buffer) {
            console.warn(`Sound not loaded or does not exist: ${name}`);
            return;
        }

        const source = audioContext.createBufferSource();
        source.buffer = sound.buffer;

        const gainNode = audioContext.createGain();
        gainNode.gain.value = Math.max(0, Math.min(1, volume));

        source.connect(gainNode);
        gainNode.connect(this.masterGain);

        source.start(0);
    }
}