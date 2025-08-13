let editorCanvas, editorCtx;
let drawing = false;
let eraserMode = false;

// Default drawing settings
let brushColor = '#3498db';
let brushSize = 20;

function getPointerPosition(event) {
    const rect = editorCanvas.getBoundingClientRect();
    const scaleX = editorCanvas.width / rect.width;
    const scaleY = editorCanvas.height / rect.height;

    // Handle both mouse and touch events
    const clientX = event.touches ? event.touches[0].clientX : event.clientX;
    const clientY = event.touches ? event.touches[0].clientY : event.clientY;

    return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY
    };
}


function startDrawing(e) {
    drawing = true;
    draw(e); // Draw a single point on click/tap
}

function stopDrawing() {
    drawing = false;
    editorCtx.beginPath(); // Reset path to prevent connecting lines on next drag
}

function draw(e) {
    if (!drawing) return;
    e.preventDefault();

    const { x, y } = getPointerPosition(e);

    editorCtx.lineWidth = brushSize;
    editorCtx.lineCap = 'round';
    editorCtx.strokeStyle = eraserMode ? editorCanvas.style.backgroundColor : brushColor;
    
    // For eraser, we need to use 'destination-out' to clear pixels
    editorCtx.globalCompositeOperation = eraserMode ? 'destination-out' : 'source-over';

    editorCtx.lineTo(x, y);
    editorCtx.stroke();
    editorCtx.beginPath();
    editorCtx.moveTo(x, y);
}

function clearCanvas() {
    editorCtx.clearRect(0, 0, editorCanvas.width, editorCanvas.height);
}

function showEditor() {
    document.getElementById('editor-modal').classList.remove('hidden');
}

function hideEditor() {
    document.getElementById('editor-modal').classList.add('hidden');
}

function resizeEditorCanvas() {
    const container = document.getElementById('editor-canvas-container');
    const width = container.clientWidth;
    const height = container.clientHeight;

    editorCanvas.width = width;
    editorCanvas.height = height;
    
    // Re-apply background color since resizing clears the canvas
    editorCanvas.style.backgroundColor = '#1a1a1a';
    clearCanvas(); // Clear to the background color
}

export function initializeEditor(creationCallback) {
    const openEditorBtn = document.getElementById('editor-button');
    const closeEditorBtn = document.getElementById('close-editor-btn');
    const createSlimeBtn = document.getElementById('create-slime-btn');

    const brushColorPicker = document.getElementById('brush-color');
    const brushSizeSlider = document.getElementById('brush-size');
    const brushSizeValue = document.getElementById('brush-size-value');
    const eraserBtn = document.getElementById('eraser-btn');
    const clearCanvasBtn = document.getElementById('clear-canvas-btn');

    editorCanvas = document.getElementById('editor-canvas');
    editorCtx = editorCanvas.getContext('2d');

    // --- Event Listeners ---
    openEditorBtn.addEventListener('click', () => {
        showEditor();
        // Delay resize to allow modal transition to finish
        setTimeout(resizeEditorCanvas, 50);
    });
    
    closeEditorBtn.addEventListener('click', hideEditor);

    createSlimeBtn.addEventListener('click', () => {
        const dataUrl = editorCanvas.toDataURL('image/png');
        creationCallback(dataUrl);
        hideEditor();
    });
    
    // Drawing events
    editorCanvas.addEventListener('mousedown', startDrawing);
    editorCanvas.addEventListener('mouseup', stopDrawing);
    editorCanvas.addEventListener('mouseout', stopDrawing);
    editorCanvas.addEventListener('mousemove', draw);
    // Touch events
    editorCanvas.addEventListener('touchstart', startDrawing, { passive: false });
    editorCanvas.addEventListener('touchend', stopDrawing);
    editorCanvas.addEventListener('touchcancel', stopDrawing);
    editorCanvas.addEventListener('touchmove', draw, { passive: false });

    // Control events
    brushColorPicker.addEventListener('input', (e) => {
        brushColor = e.target.value;
        eraserMode = false;
        eraserBtn.classList.remove('active');
    });

    brushSizeSlider.addEventListener('input', (e) => {
        brushSize = parseInt(e.target.value, 10);
        brushSizeValue.textContent = brushSize;
    });
    
    eraserBtn.addEventListener('click', () => {
        eraserMode = !eraserMode;
        eraserBtn.classList.toggle('active', eraserMode);
    });

    clearCanvasBtn.addEventListener('click', clearCanvas);
    
    window.addEventListener('resize', resizeEditorCanvas);
}