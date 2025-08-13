// Matter.js will be available on the window object
let Matter;

// Module aliases
let Engine, Render, Runner, World, Bodies, Composite, Constraint, Mouse, MouseConstraint, Events, Body;

// --- Physics engine instance variables ---
// These will be initialized in the init() function after Matter.js is loaded.
let engine, world, render, runner;
let walls = [];
let mouse, mouseConstraint;
let grabBody = null; // A single body to control the whole slime when grabbed

import { SoundManager } from './sounds.js';
import { initializeEditor } from './editor.js';
import { WebsimSocket } from '@websim/websim-socket';

// --- Database ---
const room = new WebsimSocket();
let currentUser = null;

// --- Global State ---
let currentImageUrl = './logo.png'; // To store the current image URL
let currentImageElement = null; // To store the loaded image element for scaling/info

// --- Sound ---
const soundManager = new SoundManager();
const bgMusic = document.getElementById('bg-music');
let hasInteracted = false; // To handle audio autoplay policy

// --- Settings ---
let settings = {
    volume: 0.8,
    isMuted: false,
    density: 4,      // Range 1-10. Affects particleGap.
    grabStrength: 0.01, // Range 0.001-0.1. Affects grab constraint stiffness.
    grabAll: true,
    scale: 0.6, // Range 0.1-2.0. Affects image size for particle generation.
    backgroundColor: '#111111'
};

// --- Toolbox State ---
let currentTool = 'hand'; // 'hand', 'bomb', or 'darken'
let activeBombs = [];
const BOMB_COUNTDOWN_SECONDS = 3;
const BOMB_EXPLOSION_RADIUS = 150;
const BOMB_EXPLOSION_FORCE = 0.08;
const CAMERA_SHAKE_DURATION_MS = 150;
const CAMERA_SHAKE_MAGNITUDE_PX = 10;

const particleCollisionCategory = 0x0004;
const grabBodyCategory = 0x0008;

// --- Setup ---
const container = document.getElementById('canvas-container');
let canvasWidth = window.innerWidth;
let canvasHeight = window.innerHeight;

// Wall options can be defined globally as they don't depend on Matter.js instances.
const wallOptions = { isStatic: true, render: { visible: false } };

// --- Image to Soft Body ---
const defaultLogoUrl = './logo.png';
const particleStiffness = 0.1;
const PARTICLE_WARNING_THRESHOLD = 4000;

let slimeComposite; // To hold the current logo composite
let pendingSlimeData = null; // To hold data for a spawn pending confirmation

function proceedToGenerateSlime(img, imageData) {
    // If a slime logo already exists, remove it
    if (slimeComposite) {
        World.remove(world, slimeComposite);
    }
    
    // Clear any existing bombs and their visuals
    activeBombs.forEach(bomb => {
        if (bomb.element) bomb.element.remove();
        if (bomb.intervalId) clearInterval(bomb.intervalId);
    });
    activeBombs = [];

    const scale = settings.scale;
    const imgWidth = img.width * scale;
    const imgHeight = img.height * scale;
    const data = imageData.data;

    // --- Particle logic based on density setting ---
    // Lower density = bigger particles. Higher density = smaller particles.
    // Map density (1-10) to particle size.
    const particleSize = 11 - (settings.density * 0.7); // Adjusted for new 1-10 range
    // The gap between particles should be minimal to allow movement
    const particleGap = 2;
    const totalSpacing = particleSize + particleGap;

    const columns = Math.floor(imgWidth / totalSpacing);
    const rows = Math.floor(imgHeight / totalSpacing);
    
    const startX = (canvasWidth / 2) - (imgWidth / 2);
    const startY = 150; // Adjusted starting position to be below UI elements

    const particleGrid = [];
    const particlesForComposite = [];

    for (let row = 0; row < rows; row++) {
        const particleRow = [];
        for (let col = 0; col < columns; col++) {
            const x = col * totalSpacing;
            const y = row * totalSpacing;
            
            // Sample from the center of the particle area
            const pixelX = Math.floor(x + totalSpacing / 2);
            const pixelY = Math.floor(y + totalSpacing / 2);

            if (pixelX < imgWidth && pixelY < imgHeight) {
                const pixelIndex = (Math.floor(pixelY) * Math.floor(imgWidth) + Math.floor(pixelX)) * 4;
                const alpha = data[pixelIndex + 3];

                if (alpha > 128) { // Only create particles for opaque pixels
                    const pixelColor = `rgb(${data[pixelIndex]}, ${data[pixelIndex + 1]}, ${data[pixelIndex + 2]})`;
                    const particle = Bodies.circle(startX + x, startY + y, particleSize, {
                        friction: 0.7,
                        restitution: 0.2,
                        density: 0.8,
                        collisionFilter: {
                            category: particleCollisionCategory,
                            mask: 0xFFFFFFFF // Collide with everything
                        },
                        render: {
                            fillStyle: pixelColor,
                            strokeStyle: 'rgba(0,0,0,0)',
                            lineWidth: 0
                        }
                    });
                    particleRow.push(particle);
                    particlesForComposite.push(particle);
                } else {
                    particleRow.push(null); // Placeholder for empty space
                }
            } else {
                 particleRow.push(null);
            }
        }
        particleGrid.push(particleRow);
    }
    
    slimeComposite = Composite.create({ label: 'Slime Logo' });
    Composite.add(slimeComposite, particlesForComposite);

    if (settings.grabAll) {
        // Create a single, invisible body for grabbing the whole composite
        // Make it large enough to cover the whole slime area for easy grabbing.
        grabBody = Bodies.rectangle(startX + imgWidth / 2, startY + imgHeight / 2, imgWidth, imgHeight, {
            isSensor: true, // It doesn't physically collide with anything
            render: { visible: false },
            collisionFilter: {
                category: grabBodyCategory, // A separate category for the grab body
                mask: 0x0002 // Only collides with the mouse
            }
        });
        Composite.add(slimeComposite, grabBody);
    } else {
        grabBody = null;
    }

    // Create constraints between particles and attach them to the grab body
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
            const currentParticle = particleGrid[row][col];
            if (!currentParticle) continue;

            // Add a constraint to the central grab body if it exists
            if (grabBody) {
                const grabConstraint = Constraint.create({
                    bodyA: currentParticle,
                    bodyB: grabBody,
                    stiffness: settings.grabStrength, // Use setting for grab strength
                    damping: 0.1,
                    render: { visible: false }
                });
                Composite.add(slimeComposite, grabConstraint);
            }

            // Connect to right neighbor
            if (col < columns - 1) {
                const rightParticle = particleGrid[row][col + 1];
                if (rightParticle) {
                    const constraint = Constraint.create({
                        bodyA: currentParticle, bodyB: rightParticle,
                        stiffness: particleStiffness, render: { visible: false }
                    });
                    Composite.add(slimeComposite, constraint);
                }
            }

            // Connect to bottom neighbor
            if (row < rows - 1) {
                const bottomParticle = particleGrid[row + 1][col];
                if (bottomParticle) {
                    const constraint = Constraint.create({
                        bodyA: currentParticle, bodyB: bottomParticle,
                        stiffness: particleStiffness, render: { visible: false }
                    });
                    Composite.add(slimeComposite, constraint);
                }
            }
        }
    }

    World.add(world, slimeComposite);
    hideWarningModal(); // Ensure modal is hidden after spawning
}

function generateSlime(imageUrl) {
    const img = new Image();
    // Use crossOrigin for user-uploaded images (from data URLs) or external URLs
    img.crossOrigin = "anonymous";
    img.src = imageUrl;
    img.onload = () => {
        const scale = settings.scale;
        const imgWidth = img.width * scale;
        const imgHeight = img.height * scale;

        // Use an offscreen canvas to get pixel data
        const tempCanvas = document.createElement('canvas');
        const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
        tempCanvas.width = Math.floor(imgWidth);
        tempCanvas.height = Math.floor(imgHeight);
        tempCtx.drawImage(img, 0, 0, imgWidth, imgHeight);

        const imageData = tempCtx.getImageData(0, 0, tempCanvas.width, tempCanvas.height);
        
        currentImageElement = img; // Store the loaded image element
        updateImageSizeDisplay(); // Update the size display in the settings panel

        // --- Calculate potential particle count ---
        const particleSize = 11 - (settings.density * 0.7); // Adjusted for new 1-10 range
        const particleGap = 2;
        const totalSpacing = particleSize + particleGap;
        const columns = Math.floor(imgWidth / totalSpacing);
        const rows = Math.floor(imgHeight / totalSpacing);
        let potentialParticles = 0;
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < columns; col++) {
                const x = col * totalSpacing;
                const y = row * totalSpacing;
                const pixelX = Math.floor(x + totalSpacing / 2);
                const pixelY = Math.floor(y + totalSpacing / 2);

                if (pixelX < imgWidth && pixelY < imgHeight) {
                    const pixelIndex = (Math.floor(pixelY) * Math.floor(imgWidth) + Math.floor(pixelX)) * 4;
                    const alpha = imageData.data[pixelIndex + 3];
                    if (alpha > 128) {
                        potentialParticles++;
                    }
                }
            }
        }
        
        if (potentialParticles > PARTICLE_WARNING_THRESHOLD) {
            pendingSlimeData = { img, imageData };
            showWarningModal(potentialParticles);
        } else {
            proceedToGenerateSlime(img, imageData);
        }
    };

    img.onerror = () => {
        console.error("Failed to load image:", imageUrl);
        alert("Sorry, there was a problem loading that image. Please try another one.");
    };
}

// --- Image Upload Handling ---
const imageUpload = document.getElementById('image-upload');
imageUpload.addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            currentImageUrl = e.target.result;
            // Clear pending data in case a new image is uploaded while modal is open
            pendingSlimeData = null; 
            currentImageElement = null; // Reset image element on new upload
            generateSlime(currentImageUrl);
        };
        reader.readAsDataURL(file);
    }
});

// --- AI Image Generator Logic ---
const aiGenButton = document.getElementById('ai-gen-button');
const aiGenModal = document.getElementById('ai-gen-modal');
const closeAIGenButton = document.getElementById('close-ai-gen-btn');
const generateAIImageButton = document.getElementById('generate-ai-image-btn');
const useAIImageButton = document.getElementById('use-ai-image-btn');
const generateAgainButton = document.getElementById('generate-again-btn');
const promptInput = document.getElementById('ai-prompt-input');
const aspectRatioSelect = document.getElementById('ai-aspect-ratio');
const aiGenForm = document.getElementById('ai-gen-form');
const aiGenLoading = document.getElementById('ai-gen-loading');
const aiGenResult = document.getElementById('ai-gen-result');
const aiImagePreview = document.getElementById('ai-image-preview');
const aiHistoryGrid = document.getElementById('ai-history-grid');

let generatedAIImageUrl = null;

function showAIGenModal() {
    aiGenModal.classList.remove('hidden');
    switchToAIFormView();
    populateAIHistory();
}
function hideAIGenModal() { aiGenModal.classList.add('hidden'); }

function switchToAIFormView() {
    aiGenForm.classList.remove('hidden');
    aiGenLoading.classList.add('hidden');
    aiGenResult.classList.add('hidden');
    promptInput.value = '';
    generateAIImageButton.disabled = false;
    generateAIImageButton.textContent = 'Generate';
}

function switchToAILoadingView() {
    aiGenForm.classList.add('hidden');
    aiGenLoading.classList.remove('hidden');
    aiGenResult.classList.add('hidden');
    generateAIImageButton.disabled = true;
    generateAIImageButton.textContent = 'Generating...';
}

function switchToAIResultView(imageUrl) {
    aiGenForm.classList.add('hidden');
    aiGenLoading.classList.add('hidden');
    aiGenResult.classList.remove('hidden');
    aiImagePreview.src = imageUrl;
    generatedAIImageUrl = imageUrl;
}

async function handleAIGenerate() {
    const prompt = promptInput.value.trim();
    if (!prompt) {
        alert('Please enter a prompt for the AI.');
        return;
    }

    switchToAILoadingView();

    try {
        const aspectRatio = aspectRatioSelect.value;
        const result = await websim.imageGen({
            prompt: prompt,
            aspect_ratio: aspectRatio,
        });

        if (result && result.url) {
            switchToAIResultView(result.url);
            // Save to DB
            await room.collection('ai_images').create({
                prompt: prompt,
                image_url: result.url
            });
            // Repopulate history to show the new image immediately
            populateAIHistory();
        } else {
            throw new Error('Image generation failed to return a URL.');
        }
    } catch (error) {
        console.error('AI Image Generation Error:', error);
        alert('Sorry, there was an error generating the image. Please try again.');
        switchToAIFormView(); // Reset view on error
    }
}

function handleUseAIImage() {
    if (generatedAIImageUrl) {
        currentImageUrl = generatedAIImageUrl;
        currentImageElement = null;
        generateSlime(currentImageUrl);
        hideAIGenModal();
    }
}

async function populateAIHistory() {
    if (!currentUser) return;
    try {
        const userImages = await room.collection('ai_images')
            .filter({ user_id: currentUser.id })
            .getList();
        
        // Sort by creation date, newest first
        const sortedImages = userImages.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        aiHistoryGrid.innerHTML = ''; // Clear previous entries
        if (sortedImages.length === 0) {
            aiHistoryGrid.innerHTML = '<p style="color: #888; grid-column: 1 / -1;">No creations yet. Make something amazing!</p>';
            return;
        }

        sortedImages.forEach(imgData => {
            const imgEl = document.createElement('img');
            imgEl.src = imgData.image_url;
            imgEl.alt = imgData.prompt;
            imgEl.title = `"${imgData.prompt}" - Click to use`;
            imgEl.addEventListener('click', () => {
                currentImageUrl = imgData.image_url;
                currentImageElement = null;
                generateSlime(currentImageUrl);
                hideAIGenModal();
            });
            aiHistoryGrid.appendChild(imgEl);
        });
    } catch(error) {
        console.error("Failed to load AI image history:", error);
        aiHistoryGrid.innerHTML = '<p style="color: #dc3545;">Could not load history.</p>';
    }
}

aiGenButton.addEventListener('click', showAIGenModal);
closeAIGenButton.addEventListener('click', hideAIGenModal);
generateAIImageButton.addEventListener('click', handleAIGenerate);
useAIImageButton.addEventListener('click', handleUseAIImage);
generateAgainButton.addEventListener('click', switchToAIFormView);

// --- Settings Panel Logic ---
const settingsButton = document.getElementById('settings-button');
const muteButton = document.getElementById('mute-button');
const settingsPanel = document.getElementById('settings-panel');
const closeSettingsButton = document.getElementById('close-settings');
const applySettingsButton = document.getElementById('apply-settings');

const volumeSlider = document.getElementById('volume-slider');
const densitySlider = document.getElementById('density-slider');
const grabStrengthSlider = document.getElementById('grab-strength-slider');
const grabAllToggle = document.getElementById('grab-all-toggle');
const scaleSlider = document.getElementById('scale-slider');
const bgColorPicker = document.getElementById('bg-color-picker');

// --- Value display spans ---
const volumeValueSpan = document.getElementById('volume-value');
const densityValueSpan = document.getElementById('density-value');
const grabStrengthValueSpan = document.getElementById('grab-strength-value');
const scaleValueSpan = document.getElementById('scale-value');
const imageSizeDisplay = document.getElementById('image-size-display');

// --- Add missing event listeners ---
settingsButton.addEventListener('click', () => {
    if (settingsPanel.classList.contains('visible')) {
        closeSettings();
    } else {
        openSettings();
    }
});

muteButton.addEventListener('click', toggleMute);
closeSettingsButton.addEventListener('click', closeSettings);
applySettingsButton.addEventListener('click', applySettings);

// --- Warning Modal Logic ---
const warningModal = document.getElementById('warning-modal');
const particleCountWarning = document.getElementById('particle-count-warning');
const confirmSpawnButton = document.getElementById('confirm-spawn');
const cancelSpawnButton = document.getElementById('cancel-spawn');

function showWarningModal(count) {
    particleCountWarning.textContent = count.toLocaleString();
    warningModal.classList.remove('hidden');
}

function hideWarningModal() {
    warningModal.classList.add('hidden');
}

confirmSpawnButton.addEventListener('click', () => {
    if (pendingSlimeData) {
        proceedToGenerateSlime(pendingSlimeData.img, pendingSlimeData.imageData);
        pendingSlimeData = null;
    }
    hideWarningModal();
});

cancelSpawnButton.addEventListener('click', () => {
    pendingSlimeData = null;
    hideWarningModal();
});

function updateSettingsUI() {
    // Sync sliders
    volumeSlider.value = settings.isMuted ? 0 : settings.volume;
    densitySlider.value = settings.density;
    grabStrengthSlider.value = settings.grabStrength;
    grabAllToggle.checked = settings.grabAll;
    scaleSlider.value = settings.scale;
    bgColorPicker.value = settings.backgroundColor;
    grabStrengthSlider.disabled = !settings.grabAll;

    // Sync value displays
    updateVolumeDisplay();
    updateDensityDisplay();
    updateGrabStrengthDisplay();
    updateScaleDisplay();
    updateImageSizeDisplay();
}

function openSettings() {
    updateSettingsUI(); // Sync UI with current settings values
    settingsPanel.classList.remove('hidden');
    settingsPanel.classList.add('visible');
    settingsButton.classList.remove('spin');
}

function closeSettings() {
    settingsPanel.classList.remove('visible');
    settingsPanel.classList.add('hidden');
    settingsButton.classList.add('spin');
}

function applySettings() {
    settings.volume = parseFloat(volumeSlider.value);
    settings.density = parseInt(densitySlider.value, 10);
    settings.grabStrength = parseFloat(grabStrengthSlider.value);
    settings.grabAll = grabAllToggle.checked;
    settings.scale = parseFloat(scaleSlider.value);
    settings.backgroundColor = bgColorPicker.value;
    
    updateVolume();
    updateBackgroundColor();
    
    // updateMouseConstraint needs to be called *before* generateSlime
    // so that the mouse is configured correctly for the new slime.
    updateMouseConstraint();
    
    generateSlime(currentImageUrl);
    closeSettings();
}

function updateMouseConstraint() {
    if (!mouseConstraint) return; // Guard against being called before init
    if (settings.grabAll) {
        // When grabbing all, mouse should only interact with the grab body.
        mouseConstraint.collisionFilter.mask = grabBodyCategory;
    } else {
        // When grabbing individual particles, only interact with them.
        mouseConstraint.collisionFilter.mask = particleCollisionCategory;
    }
    // If grabAll is off, we still want to interact with particles.
    if (!settings.grabAll) {
        mouseConstraint.collisionFilter.mask = particleCollisionCategory;
    }
}

function updateVolume() {
    const newVolume = settings.isMuted ? 0 : settings.volume;
    soundManager.masterGain.gain.value = newVolume;
    if (bgMusic) {
        bgMusic.volume = newVolume;
    }
}

function updateBackgroundColor() {
    if (render && render.canvas) {
        render.canvas.style.backgroundColor = settings.backgroundColor;
    }
}

// --- Value Display Updaters ---
function updateVolumeDisplay() {
    volumeValueSpan.textContent = Math.round(volumeSlider.value * 100);
}

function updateDensityDisplay() {
    densityValueSpan.textContent = `${densitySlider.value}x`;
}

function updateGrabStrengthDisplay() {
    grabStrengthValueSpan.textContent = parseFloat(grabStrengthSlider.value).toFixed(3);
}

function updateScaleDisplay() {
    scaleValueSpan.textContent = `${parseFloat(scaleSlider.value).toFixed(2)}x`;
}

function updateImageSizeDisplay() {
    if (currentImageElement) {
        const scale = parseFloat(scaleSlider.value);
        const scaledWidth = Math.round(currentImageElement.width * scale);
        const scaledHeight = Math.round(currentImageElement.height * scale);
        imageSizeDisplay.textContent = `${scaledWidth} x ${scaledHeight}`;
    } else {
        imageSizeDisplay.textContent = 'N/A';
    }
}

function toggleMute() {
    settings.isMuted = !settings.isMuted;
    
    if (settings.isMuted) {
        muteButton.textContent = '🔇';
        volumeSlider.value = 0; // Visually reflect mute state on slider
    } else {
        muteButton.textContent = '🔊';
        volumeSlider.value = settings.volume; // Restore slider to pre-mute value
    }
    
    updateVolume();
    updateVolumeDisplay(); // Update number counter as well
}

function handleFirstInteraction() {
    if (!hasInteracted) {
        hasInteracted = true;
        if (bgMusic.paused) {
           bgMusic.play().catch(e => console.error("BG music play failed:", e));
        }
        // Resume audio context if it was suspended
        if (soundManager.audioContext && soundManager.audioContext.state === 'suspended') {
            soundManager.audioContext.resume();
        }
    }
}

// --- Toolbox Logic ---

function darkenColor(rgbString) {
    if (!rgbString || !rgbString.startsWith('rgb')) return 'rgb(50,50,50)'; // Fallback
    const [r, g, b] = rgbString.match(/\d+/g).map(Number);
    const factor = 0.4;
    return `rgb(${Math.round(r * factor)}, ${Math.round(g * factor)}, ${Math.round(b * factor)})`;
}

function createExplosionVisual(x, y) {
    const explosionEl = document.createElement('div');
    explosionEl.className = 'explosion';
    explosionEl.style.left = `${x}px`;
    explosionEl.style.top = `${y}px`;
    // The 'scale' CSS transform property expects a unitless number, not pixels.
    // BOMB_EXPLOSION_RADIUS is the desired final radius in pixels for a 1x1 element.
    explosionEl.style.setProperty('--radius', BOMB_EXPLOSION_RADIUS); 
    container.appendChild(explosionEl);

    // Remove the element after the animation finishes
    setTimeout(() => {
        explosionEl.remove();
    }, 400); // Corresponds to animation duration in CSS
}

function triggerCameraShake() {
    container.classList.add('shake');
    setTimeout(() => {
        container.classList.remove('shake');
    }, CAMERA_SHAKE_DURATION_MS);
}

function explodeBomb(bombId) {
    const bombIndex = activeBombs.findIndex(b => b.id === bombId);
    if (bombIndex === -1) return;

    const bomb = activeBombs[bombIndex];
    activeBombs.splice(bombIndex, 1); // Remove from active list

    // Stop the countdown timer and remove the element
    clearInterval(bomb.intervalId);
    if (bomb.element) bomb.element.remove();
    if (bomb.body) World.remove(world, bomb.body); // Remove physics body
    
    soundManager.play('explosion');
    createExplosionVisual(bomb.body.position.x, bomb.body.position.y);
    triggerCameraShake();

    if (!slimeComposite) return;

    const particles = Composite.allBodies(slimeComposite);
    const allConstraints = Composite.allConstraints(slimeComposite);
    const particlesToRemove = []; // Array to collect particles for removal

    particles.forEach(p => {
        // Don't affect the main grab body
        if (p === grabBody) return;

        const distance = Math.sqrt(Math.pow(p.position.x - bomb.body.position.x, 2) + Math.pow(p.position.y - bomb.body.position.y, 2));

        if (distance <= BOMB_EXPLOSION_RADIUS) {
            const newColor = darkenColor(p.render.fillStyle);
            const rgbValues = newColor.match(/\d+/g);
            if (!rgbValues) return; // Something went wrong with parsing, skip this particle
            
            const [r, g, b] = rgbValues.map(Number);
            
            // If the color is "insanely dark" (e.g., sum of RGB is very low), mark for removal.
            const INSANELY_DARK_THRESHOLD = 30;
            if ((r + g + b) < INSANELY_DARK_THRESHOLD) {
                particlesToRemove.push(p);
            } else {
                // Otherwise, just darken the particle and apply force
                p.render.fillStyle = newColor;

                const forceMagnitude = BOMB_EXPLOSION_FORCE * (1 - (distance / BOMB_EXPLOSION_RADIUS));
                const angle = Math.atan2(p.position.y - bomb.body.position.y, p.position.x - bomb.body.position.x);
                const force = {
                    x: Math.cos(angle) * forceMagnitude,
                    y: Math.sin(angle) * forceMagnitude
                };
                Body.applyForce(p, p.position, force);
                
                // Find and remove constraints attached to this particle to let it break free
                const constraintsToRemove = allConstraints.filter(c => c.bodyA === p || c.bodyB === p);
                if (constraintsToRemove.length > 0) {
                    Composite.remove(slimeComposite, constraintsToRemove, true); // Deep remove
                }
            }
        }
    });

    // After iterating, remove all the particles marked as "insanely dark"
    if (particlesToRemove.length > 0) {
        Composite.remove(slimeComposite, particlesToRemove, true);
    }
}

function placeBomb(position) {
    const id = Date.now() + Math.random();
    let countdown = BOMB_COUNTDOWN_SECONDS;

    // Create the physics body for the bomb
    const bombBody = Bodies.circle(position.x, position.y, 20, {
        friction: 0.3,
        restitution: 0.6,
        density: 0.9,
        render: { visible: false } // We'll use a DOM element for visuals
    });
    World.add(world, bombBody);

    const bombElement = document.createElement('div');
    bombElement.className = 'bomb';
    // Position will be updated dynamically
    bombElement.style.left = `${position.x}px`;
    bombElement.style.top = `${position.y}px`;
    bombElement.textContent = countdown;
    container.appendChild(bombElement);
    
    soundManager.play('place_bomb');

    const intervalId = setInterval(() => {
        countdown--;
        bombElement.textContent = countdown > 0 ? countdown : '💥';
        if (countdown <= 0) {
            clearInterval(intervalId);
        } else {
            soundManager.play('bomb_tick');
        }
    }, 1000);

    const bomb = {
        id,
        body: bombBody, // Store the physics body
        element: bombElement,
        intervalId,
    };

    activeBombs.push(bomb);

    setTimeout(() => {
        explodeBomb(id);
    }, BOMB_COUNTDOWN_SECONDS * 1000);
}

function setupToolbox() {
    const handToolBtn = document.getElementById('tool-hand');
    const bombToolBtn = document.getElementById('tool-bomb');
    const darkenToolBtn = document.getElementById('tool-darken');

    const setTool = (tool) => {
        currentTool = tool;
        handToolBtn.classList.toggle('active', tool === 'hand');
        bombToolBtn.classList.toggle('active', tool === 'bomb');
        darkenToolBtn.classList.toggle('active', tool === 'darken');
        
        // Reset mouse grabbing behavior
        mouseConstraint.body = null;

        if (tool === 'hand') {
            render.canvas.style.cursor = 'grab';
            updateMouseConstraint(); 
        } else if (tool === 'darken') {
            render.canvas.style.cursor = 'crosshair'; // Or a custom brush cursor
            mouseConstraint.collisionFilter.mask = particleCollisionCategory;
        } else { // Bomb tool
            render.canvas.style.cursor = 'crosshair';
            if (mouseConstraint) {
                mouseConstraint.collisionFilter.mask = 0x0000;
            }
        }
    };
    
    handToolBtn.addEventListener('click', () => setTool('hand'));
    bombToolBtn.addEventListener('click', () => setTool('bomb'));
    darkenToolBtn.addEventListener('click', () => setTool('darken'));

    // Handle mouse clicks for tool actions
    const handleToolAction = (event) => {
        if (currentTool === 'bomb') {
            // Prevent placing bombs when clicking UI elements over the canvas
            if (event.target !== render.canvas) return;
            
            // Use the Matter.js mouse object's position, as it's already
            // translated into world coordinates, handling both mouse and touch.
            const position = mouse.position;

            placeBomb(position);
        }
    };
    
    // Use 'mousedown' for desktop and 'touchstart' for mobile.
    // Matter.js's mouse module automatically handles these events and updates
    // the mouse.position, so we can use a single handler.
    render.canvas.addEventListener('mousedown', handleToolAction);
    render.canvas.addEventListener('touchstart', handleToolAction, { passive: true });

    render.canvas.addEventListener('mouseup', (e) => {
        if(currentTool === 'hand') {
            render.canvas.style.cursor = 'grab';
        }
    });
    
    // Set initial cursor
    render.canvas.style.cursor = 'grab';
}

// --- Keybinds ---
function handleKeydown(event) {
    // Ignore keypresses if an input is focused, to not interfere with typing.
    if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable) {
        return;
    }

    switch (event.key.toLowerCase()) {
        case 'r':
            // Respawn the current image
            generateSlime(currentImageUrl);
            break;
        case 'm': // Add keybind for UI visibility toggle
            toggleUIVisibility();
            break;
        case 'b': // Add keybind for bomb tool
            document.getElementById('tool-bomb').click();
            break;
        case 'h': // Add keybind for hand tool
            document.getElementById('tool-hand').click();
            break;
        case 'd': // Add keybind for darken tool
            document.getElementById('tool-darken').click();
            break;
    }
}

function toggleUIVisibility() {
    const uiContainer = document.getElementById('ui-container');
    const topBar = document.getElementById('top-bar');
    const settingsPanel = document.getElementById('settings-panel');
    const mobileControls = document.getElementById('mobile-controls');
    const toolbox = document.getElementById('toolbox');

    // Toggle a class that handles fading and pointer events
    const isHiding = !uiContainer.classList.contains('ui-hidden');
    uiContainer.classList.toggle('ui-hidden', isHiding);
    topBar.classList.toggle('ui-hidden', isHiding);
    mobileControls.classList.toggle('ui-hidden', isHiding);
    toolbox.classList.toggle('ui-hidden', isHiding);

    // If we are hiding the UI and the settings panel is open, close it.
    if (isHiding && settingsPanel.classList.contains('visible')) {
        closeSettings();
    }
}

document.addEventListener('keydown', handleKeydown);
document.body.addEventListener('mousedown', handleFirstInteraction, { once: true });
document.body.addEventListener('touchstart', handleFirstInteraction, { once: true });

volumeSlider.addEventListener('input', () => {
    const newVolume = parseFloat(volumeSlider.value);
    if (newVolume > 0 && settings.isMuted) {
        settings.isMuted = false; // Unmute if slider is moved
        muteButton.textContent = '🔊';
    } else if (newVolume === 0 && !settings.isMuted) {
        settings.isMuted = true; // Mute if slider is moved to 0
        muteButton.textContent = '🔇';
    }
    
    if (!settings.isMuted) {
        settings.volume = newVolume;
    }
    
    updateVolume();
    updateVolumeDisplay();
});

densitySlider.addEventListener('input', updateDensityDisplay);
grabStrengthSlider.addEventListener('input', updateGrabStrengthDisplay);

grabAllToggle.addEventListener('change', () => {
    grabStrengthSlider.disabled = !grabAllToggle.checked;
});

scaleSlider.addEventListener('input', () => {
    updateScaleDisplay();
    updateImageSizeDisplay(); // Update size display in real-time as slider moves
});

bgColorPicker.addEventListener('input', () => {
    settings.backgroundColor = bgColorPicker.value;
    updateBackgroundColor();
});

// --- Mobile Controls Logic ---
function setupMobileControls() {
    const isMobile = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const mobileControls = document.getElementById('mobile-controls');

    if (isMobile) {
        mobileControls.classList.remove('hidden');
    }

    const respawnBtn = document.getElementById('mobile-respawn-btn');
    const uiToggleBtn = document.getElementById('mobile-ui-toggle-btn');

    respawnBtn.addEventListener('click', (e) => {
        e.stopPropagation(); // Prevent triggering other UI elements
        generateSlime(currentImageUrl);
    });

    uiToggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleUIVisibility();
    });
}

// --- Initial Load ---
async function init() {
    // Get current user info for database operations
    try {
        currentUser = await window.websim.getCurrentUser();
    } catch (e) {
        console.warn("Could not get current user. AI history will be disabled.");
    }
    
    // Easter Egg Check: 0.1% chance
    const isJellyMarioMode = Math.random() < 0.001;
    let initialLogoUrl = defaultLogoUrl;

    if (isJellyMarioMode) {
        document.getElementById('main-title').textContent = 'Jelly Mario';
        bgMusic.src = '/Super Mario Bros Theme.mp3';
        initialLogoUrl = '/smb1 mario idle.webp';
    }

    // 1. Wait for Matter.js to load
    await window.matter_js_loaded;

    // 2. Assign Matter.js modules to local variables
    Matter = window.Matter;
    ({ Engine, Render, Runner, World, Bodies, Composite, Constraint, Mouse, MouseConstraint, Events, Body } = Matter);

    // 3. Create engine and world
    engine = Engine.create();
    world = engine.world;
    engine.world.gravity.y = 1;

    // 4. Create renderer
    render = Render.create({
        element: container,
        engine: engine,
        options: {
            width: canvasWidth,
            height: canvasHeight,
            wireframes: false,
            background: 'transparent',
            pixelRatio: window.devicePixelRatio || 1
        }
    });
    Render.run(render);

    // 5. Create runner
    runner = Runner.create();
    Runner.run(runner, engine);

    // 6. Create walls
    walls = [
        Bodies.rectangle(canvasWidth / 2, canvasHeight + 25, canvasWidth, 50, wallOptions), // Floor
        Bodies.rectangle(canvasWidth + 25, canvasHeight / 2, 50, canvasHeight, wallOptions), // Right wall
        Bodies.rectangle(-25, canvasHeight / 2, 50, canvasHeight, wallOptions), // Left wall
        Bodies.rectangle(canvasWidth / 2, -25, canvasWidth, 50, wallOptions) // Ceiling
    ];
    World.add(world, walls);

    // 7. Create mouse control
    mouse = Mouse.create(render.canvas);
    mouseConstraint = MouseConstraint.create(engine, {
        mouse: mouse,
        constraint: {
            stiffness: 0.9,
            render: { visible: false }
        },
        collisionFilter: {
            category: 0x0002,
            mask: 0xFFFFFFFF
        }
    });
    World.add(world, mouseConstraint);
    render.mouse = mouse;

    // 8. Set up Physics Event Listeners
    let wasGrabbing = false;
    Events.on(engine, 'beforeUpdate', () => {
        // Sync bomb visuals with physics bodies
        activeBombs.forEach(bomb => {
            const { x, y } = bomb.body.position;
            bomb.element.style.left = `${x}px`;
            bomb.element.style.top = `${y}px`;
        });
        
        const isGrabbing = !!mouseConstraint.body;
        if (currentTool === 'hand' && isGrabbing && !wasGrabbing) {
            render.canvas.style.cursor = 'grabbing';
            soundManager.play('grab');
        } else if (currentTool === 'hand' && !isGrabbing && wasGrabbing) {
            render.canvas.style.cursor = 'grab';
            soundManager.play('release');
        } else if (currentTool === 'darken' && isGrabbing) {
            // If the darken tool is active and grabbing a particle, darken it.
            mouseConstraint.body.render.fillStyle = darkenColor(mouseConstraint.body.render.fillStyle);
        }
        wasGrabbing = isGrabbing;
    });

    Events.on(engine, 'collisionStart', (event) => {
        const pairs = event.pairs;
        for (let i = 0; i < pairs.length; i++) {
            const pair = pairs[i];
            const isSlimeCollision = (slimeComposite && Composite.allBodies(slimeComposite).includes(pair.bodyA)) ||
                                     (slimeComposite && Composite.allBodies(slimeComposite).includes(pair.bodyB));

            if (isSlimeCollision) {
                if (pair.bodyA.isStatic || pair.bodyB.isStatic) {
                    if (Math.random() > 0.85) {
                        const collisionIntensity = Math.min(pair.collision.depth / 5, 1.0);
                        soundManager.play('splat', collisionIntensity);
                    }
                }
            }
        }
    });

    // 9. Final setup and initial slime spawn
    currentImageUrl = initialLogoUrl;
    updateVolume(); // Set initial volume
    updateMouseConstraint();
    setupToolbox();
    initializeEditor((dataUrl) => {
        currentImageUrl = dataUrl;
        currentImageElement = null; // Reset image element for custom drawing
        generateSlime(currentImageUrl);
    });
    generateSlime(currentImageUrl);
    settingsButton.classList.add('spin');
    setupMobileControls(); // Setup mobile-specific UI
}

// Kick off the initialization process
init();

// Handle window resizing
window.addEventListener('resize', () => {
    // This check is important, as resize could fire before init() is complete.
    if (!render || !world || !walls) return;
    
    canvasWidth = window.innerWidth;
    canvasHeight = window.innerHeight;

    // Update renderer
    render.canvas.width = canvasWidth;
    render.canvas.height = canvasHeight;
    render.options.width = canvasWidth;
    render.options.height = canvasHeight;

    // Update background color on resize
    updateBackgroundColor();

    // Update walls
    World.remove(world, walls);
    walls = [
        Bodies.rectangle(canvasWidth / 2, canvasHeight + 25, canvasWidth, 50, wallOptions), // Floor
        Bodies.rectangle(canvasWidth + 25, canvasHeight / 2, 50, canvasHeight, wallOptions), // Right wall
        Bodies.rectangle(-25, canvasHeight / 2, 50, canvasHeight, wallOptions), // Left wall
        Bodies.rectangle(canvasWidth / 2, -25, canvasWidth, 50, wallOptions) // Ceiling
    ];
    World.add(world, walls);
});