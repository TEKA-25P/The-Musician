window.tailwind = window.tailwind || {};
window.tailwind.config = {
    theme: {
        extend: {
            fontFamily: {
                sans: ['Plus Jakarta Sans', 'sans-serif'],
                serif: ['Playfair Display', 'serif'],
            },
            colors: {
                brand: {
                    cyan: '#06b6d4',
                    purple: '#8b5cf6',
                    emerald: '#10b981',
                    dark: '#0f172a',
                    slate: '#1e293b'
                }
            },
            animation: {
                'pulse-glow': 'pulseGlow 3s infinite ease-in-out',
                'float': 'float 6s infinite ease-in-out',
                'shimmer': 'shimmer 2.5s infinite linear',
            },
            keyframes: {
                pulseGlow: {
                    '0%, 100%': { boxShadow: '0 0 20px rgba(6, 182, 212, 0.3), inset 0 0 15px rgba(6, 182, 212, 0.2)' },
                    '50%': { boxShadow: '0 0 35px rgba(139, 92, 246, 0.5), inset 0 0 25px rgba(139, 92, 246, 0.3)' }
                },
                float: {
                    '0%, 100%': { transform: 'translateY(0px)' },
                    '50%': { transform: 'translateY(-12px)' }
                },
                shimmer: {
                    '0%': { backgroundPosition: '-200% 0' },
                    '100%': { backgroundPosition: '200% 0' }
                }
            }
        }
    }
};

const pdfJsUrl = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const midiModuleUrl = 'https://cdn.jsdelivr.net/npm/@tonejs/midi@2.0.28/+esm';
const soundfontModuleUrl = 'https://cdn.jsdelivr.net/npm/smplr@1.2.1/+esm';
const midiScheduleLeadSeconds = 0.1;
let pdfJsPromise;
let midiLibrariesPromise;
let activeMidiPlayback;
let pendingMidiButton;
const scoreSyncStates = new WeakMap();
const pdfDocuments = new WeakMap();

function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve();
    if (pdfJsPromise) return pdfJsPromise;

    pdfJsPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = pdfJsUrl;
        script.onload = () => resolve();
        script.onerror = () => {
            pdfJsPromise = null;
            reject(new Error('Failed to load PDF.js.'));
        };
        document.head.appendChild(script);
    });
    return pdfJsPromise;
}

async function renderPdfPage(pdf, pageNumber, container, requestId, pageRequestId) {
    const page = await pdf.getPage(pageNumber);
    if (
        container.dataset.pdfRequestId !== requestId
        || container.dataset.pdfPageRequestId !== pageRequestId
    ) return;

    const containerWidth = container.clientWidth || 600;
    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const scale = Math.max(1.0, (containerWidth - 30) / unscaledViewport.width);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    if (!context) throw new Error('Unable to create a canvas for the PDF page.');

    canvas.className = 'pdf-page-canvas';
    canvas.height = viewport.height;
    canvas.width = viewport.width;
    await page.render({ canvasContext: context, viewport }).promise;
    if (
        container.dataset.pdfRequestId !== requestId
        || container.dataset.pdfPageRequestId !== pageRequestId
    ) return;

    const image = document.createElement('img');
    image.className = 'pdf-page-image';
    image.alt = `Sheet music page ${pageNumber}`;
    image.src = canvas.toDataURL('image/png');
    const pageFrame = document.createElement('div');
    pageFrame.className = 'pdf-page-frame';
    pageFrame.dataset.pageNumber = String(pageNumber);
    pageFrame.appendChild(image);
    canvas.width = 0;
    canvas.height = 0;
    const previousFrame = container.querySelector('.pdf-page-frame');
    if (previousFrame) previousFrame.remove();
    const loading = container.querySelector('.pdf-page-loading');
    if (loading) loading.remove();
    const navigation = container.querySelector('.pdf-page-navigation');
    container.insertBefore(pageFrame, navigation || null);
    const scoreState = scoreSyncStates.get(container);
    if (scoreState) {
        attachScoreOverlay(scoreState, pageNumber);
        if (activeMidiPlayback && activeMidiPlayback.syncState === scoreState) {
            updateSynchronizedScore(scoreState, Number(activeMidiPlayback.progress.value));
        }
    }
}

function updatePdfPageControls(container, pageNumber, pageCount) {
    const navigation = container.querySelector('.pdf-page-navigation');
    if (!navigation) return;

    const previousButton = navigation.querySelector('[data-page-direction="previous"]');
    const nextButton = navigation.querySelector('[data-page-direction="next"]');
    const pageLabel = navigation.querySelector('.pdf-page-count');
    previousButton.disabled = pageNumber <= 1;
    nextButton.disabled = pageNumber >= pageCount;
    pageLabel.textContent = `Page ${pageNumber} of ${pageCount}`;
}

async function showPdfPage(container, pdf, pageNumber, requestId) {
    const pageRequestId = `${requestId}-${Math.random()}`;
    container.dataset.pdfPageRequestId = pageRequestId;
    const page = Math.min(Math.max(pageNumber, 1), pdf.numPages);
    container.dataset.currentPage = String(page);
    updatePdfPageControls(container, page, pdf.numPages);

    const existingFrame = container.querySelector('.pdf-page-frame');
    if (existingFrame) existingFrame.remove();
    let loading = container.querySelector('.pdf-page-loading');
    if (!loading) {
        loading = document.createElement('div');
        loading.className = 'pdf-loading pdf-page-loading';
        loading.textContent = 'Rendering page...';
        container.appendChild(loading);
    }

    await renderPdfPage(pdf, page, container, requestId, pageRequestId);
}

async function renderPdfViewer(container) {
    const pdfUrl = container.getAttribute('data-pdf');
    if (!pdfUrl) return;

    const requestId = String(Date.now()) + Math.random();
    container.dataset.pdfRequestId = requestId;
    container.classList.add('pdf-viewer-container');
    container.innerHTML = '<div class="pdf-loading">Loading sheet...</div>';

    try {
        let state = pdfDocuments.get(container);
        if (!state || state.url !== pdfUrl) {
            await loadPdfJs();
            window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
            const pdf = await window.pdfjsLib.getDocument(pdfUrl).promise;
            state = { url: pdfUrl, pdf };
            pdfDocuments.set(container, state);
        }
        if (container.dataset.pdfRequestId !== requestId) return;

        container.innerHTML = '';
        const navigation = document.createElement('div');
        navigation.className = 'pdf-page-navigation';
        const previousButton = document.createElement('button');
        previousButton.type = 'button';
        previousButton.className = 'pdf-page-button';
        previousButton.dataset.pageDirection = 'previous';
        previousButton.textContent = 'Previous';
        const pageLabel = document.createElement('span');
        pageLabel.className = 'pdf-page-count';
        const nextButton = document.createElement('button');
        nextButton.type = 'button';
        nextButton.className = 'pdf-page-button';
        nextButton.dataset.pageDirection = 'next';
        nextButton.textContent = 'Next';
        navigation.append(previousButton, pageLabel, nextButton);
        container.append(navigation);

        const pageNumber = Math.min(
            Math.max(Number(container.dataset.currentPage) || 1, 1),
            state.pdf.numPages
        );
        previousButton.addEventListener('click', () => {
            showPdfPage(container, state.pdf, Number(container.dataset.currentPage) - 1, requestId)
                .catch(error => {
                    console.error('Error rendering PDF page:', error);
                    container.innerHTML = '<div class="pdf-error">Failed to render this page.</div>';
                });
        });
        nextButton.addEventListener('click', () => {
            showPdfPage(container, state.pdf, Number(container.dataset.currentPage) + 1, requestId)
                .catch(error => {
                    console.error('Error rendering PDF page:', error);
                    container.innerHTML = '<div class="pdf-error">Failed to render this page.</div>';
                });
        });
        await showPdfPage(container, state.pdf, pageNumber, requestId);
    } catch (error) {
        console.error('Error loading PDF:', error);
        if (container.dataset.pdfRequestId !== requestId) return;
        container.innerHTML =
            `<div class="pdf-error">Failed to load PDF. <a href="${pdfUrl}" target="_blank" rel="noopener noreferrer">Download instead</a></div>`;
    }
}

function getScoreSyncContainer(viewer) {
    let container = viewer.nextElementSibling;
    if (!container || !container.classList.contains('score-sync-viewer')) {
        container = document.createElement('div');
        container.className = 'score-sync-viewer';
        container.hidden = true;
        viewer.insertAdjacentElement('afterend', container);
    }
    return container;
}

async function loadScoreSync(viewer, instrument, theme, forceReload = false) {
    const container = getScoreSyncContainer(viewer);
    const baseUrl = viewer.getAttribute('data-pdf')
        .replace(/_(dark|light|vintage)\.pdf$/i, '');
    const manifestUrl = `${baseUrl}_sync.json`;
    container.dataset.theme = theme;
    const previousState = scoreSyncStates.get(viewer);

    if (!forceReload && previousState && previousState.key === manifestUrl) {
        attachScoreOverlay(previousState, Number(viewer.dataset.currentPage) || 1);
        return previousState;
    }
    if (forceReload) scoreSyncStates.delete(viewer);

    const requestId = `${Date.now()}-${Math.random()}`;
    viewer.dataset.syncRequestId = requestId;
    container.hidden = true;
    container.replaceChildren();

    try {
        const manifestResponse = await fetch(manifestUrl);
        if (!manifestResponse.ok) {
            throw new Error(`Failed to load synchronized score (${manifestResponse.status}).`);
        }
        const manifest = await manifestResponse.json();
        if (viewer.dataset.syncRequestId !== requestId) return null;
        if (!Array.isArray(manifest.pages) || !Array.isArray(manifest.events)) {
            throw new Error('The synchronized score manifest is invalid.');
        }
        container.innerHTML = '';
        const scoreState = {
            key: manifestUrl,
            viewer,
            events: manifest.events,
            container,
            pages: [],
            eventNodes: new Map(),
            activeEventIds: new Set(),
            markers: new Map(),
            currentPageIndex: 0,
            currentFrame: null
        };

        for (const [pageIndex, pageFile] of manifest.pages.entries()) {
            const pageUrl = new URL(pageFile, new URL(manifestUrl, document.baseURI));
            const pageResponse = await fetch(pageUrl);
            if (!pageResponse.ok) {
                throw new Error(`Failed to load synchronized score page (${pageResponse.status}).`);
            }

            const svgText = await pageResponse.text();
            if (viewer.dataset.syncRequestId !== requestId) return null;
            const svgDocument = new DOMParser().parseFromString(svgText, 'image/svg+xml');
            const svgRoot = svgDocument.documentElement;
            if (svgRoot.localName !== 'svg' || svgDocument.querySelector('parsererror')) {
                throw new Error('The synchronized score contains invalid SVG.');
            }

            const importedSvg = document.importNode(svgRoot, true);
            importedSvg.classList.add('score-marker-overlay');
            importedSvg.setAttribute('aria-hidden', 'true');

            importedSvg.querySelectorAll('[data-event-id]').forEach(noteElement => {
                const eventId = noteElement.getAttribute('data-event-id');
                if (!scoreState.eventNodes.has(eventId)) {
                    scoreState.eventNodes.set(eventId, []);
                }
                scoreState.eventNodes.get(eventId).push({
                    element: noteElement,
                    pageIndex,
                    svg: importedSvg
                });
            });
            scoreState.pages.push({ svg: importedSvg });
        }

        if (viewer.dataset.syncRequestId !== requestId) return null;
        if (!scoreState.pages.length || !scoreState.events.length) {
            throw new Error('No synchronized note data is available for this score.');
        }
        const pdfState = pdfDocuments.get(viewer);
        if (!pdfState) throw new Error('The original PDF is not ready for score following.');
        if (pdfState.pdf.numPages !== scoreState.pages.length) {
            throw new Error('The score overlay page count does not match the original PDF.');
        }
        scoreSyncStates.set(viewer, scoreState);
        attachScoreOverlay(scoreState, Number(viewer.dataset.currentPage) || 1);
        return scoreState;
    } catch (error) {
        if (viewer.dataset.syncRequestId === requestId) {
            container.innerHTML = `<div class="pdf-error">${error.message}</div>`;
        }
        throw error;
    }
}

function attachScoreOverlay(scoreState, pageNumber) {
    const pageIndex = Number(pageNumber) - 1;
    const page = scoreState.pages[pageIndex];
    const frame = scoreState.viewer.querySelector('.pdf-page-frame');
    if (!page || !frame) return false;
    if (scoreState.currentPageIndex === pageIndex && scoreState.currentFrame === frame) {
        return true;
    }

    scoreState.pages.forEach(scorePage => scorePage.svg.remove());
    scoreState.markers.forEach(note => {
        note.classList.remove('score-note-glow');
        note.style.removeProperty('--score-note-color');
    });
    scoreState.markers.clear();
    scoreState.activeEventIds.clear();
    scoreState.currentPageIndex = pageIndex;
    scoreState.currentFrame = frame;
    frame.appendChild(page.svg);
    return true;
}

function setScoreFollowVisible(viewer, enabled) {
    const container = getScoreSyncContainer(viewer);
    viewer.hidden = false;
    viewer.classList.toggle('is-score-following', enabled);
    container.hidden = true;
    if (!enabled) {
        const scoreState = scoreSyncStates.get(viewer);
        if (scoreState) {
            clearSynchronizedScore(scoreState);
            scoreState.pages.forEach(page => page.svg.remove());
            scoreState.currentFrame = null;
        }
    }
}

function initializePdfViewers() {
    document.querySelectorAll('.pdf-viewer').forEach(renderPdfViewer);
}

function initializeSheetMediaControls() {
    const sheetCards = document.querySelectorAll(
        '.sheet-card[data-category="piano"], .sheet-card[data-category="guitar"]'
    );

    sheetCards.forEach(card => {
        const viewer = card.querySelector('.pdf-viewer');
        if (!viewer) return;

        const defaultPdfUrl = viewer.getAttribute('data-pdf');
        if (!defaultPdfUrl) return;

        const sheetBaseUrl = defaultPdfUrl.replace(/_(dark|light|vintage)\.pdf$/i, '');
        if (sheetBaseUrl === defaultPdfUrl) {
            console.error('Sheet PDF filename must include a theme suffix:', defaultPdfUrl);
            return;
        }

        const heading = card.querySelector('h2');
        const instrument = heading ? heading.textContent.replace(/\s+Sheet$/i, '') : 'Sheet';
        const controls = document.createElement('div');
        controls.className = 'sheet-controls';

        const themeLabel = document.createElement('label');
        themeLabel.className = 'sheet-theme-control';
        themeLabel.textContent = 'Theme';

        const themeSelect = document.createElement('select');
        themeSelect.className = 'sheet-theme-select';
        themeSelect.setAttribute('aria-label', `${instrument} sheet theme`);

        ['dark', 'light', 'vintage'].forEach(theme => {
            const option = document.createElement('option');
            option.value = theme;
            option.textContent = theme.charAt(0).toUpperCase() + theme.slice(1);
            themeSelect.appendChild(option);
        });

        themeSelect.value = 'dark';
        viewer.dataset.theme = themeSelect.value;
        viewer.dataset.scoreInstrument = card.dataset.category;
        themeSelect.addEventListener('change', () => {
            viewer.setAttribute('data-pdf', `${sheetBaseUrl}_${themeSelect.value}.pdf`);
            viewer.dataset.theme = themeSelect.value;
            renderPdfViewer(viewer);
            viewer.dispatchEvent(new Event('scorethemechange'));
        });
        themeLabel.appendChild(themeSelect);

        controls.appendChild(themeLabel);
        viewer.insertAdjacentElement('beforebegin', controls);
    });

    initializeSheetAudioPlayer();
}

function getInstrumentSheetViewer(instrument) {
    const card = document.querySelector(`.sheet-card[data-category="${instrument}"]`);
    return card ? card.querySelector('.pdf-viewer') : null;
}

function showInstrumentSheet(instrument) {
    const filterButton = document.querySelector(`.filter-btn[data-filter="${instrument}"]`);
    if (filterButton && !filterButton.classList.contains('active')) {
        filterButton.click();
    }
}

function noteNameFromMidi(midi) {
    const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    return `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

const noteThemeColors = {
    dark: '#22d3ee',
    light: '#d4a017',
    vintage: '#22c55e'
};

function getNoteColor(theme) {
    return noteThemeColors[theme] || noteThemeColors.dark;
}

function renderInstrumentVisualizer(container, instrument) {
    container.replaceChildren();
    container.classList.toggle('is-guitar', instrument === 'guitar');
    container.classList.toggle('is-piano', instrument === 'piano');

    const heading = document.createElement('h3');
    heading.textContent = instrument === 'guitar' ? 'Guitar fretboard' : 'Piano keyboard';
    container.appendChild(heading);

    if (instrument === 'guitar') {
        const fretboard = document.createElement('div');
        fretboard.className = 'guitar-fretboard';
        const stringTunings = [64, 59, 55, 50, 45, 40];
        const fretCount = 24;
        const candidatesByMidi = new Map();

        stringTunings.forEach((openMidi, stringIndex) => {
            const stringRow = document.createElement('div');
            stringRow.className = 'guitar-string-row';
            stringRow.setAttribute('aria-label', `String ${stringIndex + 1}`);

            for (let fret = 0; fret <= fretCount; fret++) {
                const cell = document.createElement('div');
                cell.className = 'guitar-fret-cell';
                cell.dataset.fret = String(fret);
                if (fret === 0) cell.classList.add('is-open-string');
                if (
                    stringIndex === 2
                    && [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(fret)
                ) {
                    cell.classList.add('has-position-marker');
                }
                if (fret === 0 || fret === 5 || fret === 7 || fret === 9 || fret === 12 || fret === 15 || fret === 17 || fret === 19 || fret === 21 || fret === 24) {
                    const label = document.createElement('span');
                    label.textContent = fret === 0 ? noteNameFromMidi(openMidi) : '';
                    cell.appendChild(label);
                }
                const midi = openMidi + fret;
                if (!candidatesByMidi.has(midi)) candidatesByMidi.set(midi, []);
                candidatesByMidi.get(midi).push({ cell, fret, stringIndex });
                stringRow.appendChild(cell);
            }

            fretboard.appendChild(stringRow);
        });

        candidatesByMidi.forEach((candidates, midi) => {
            candidates.sort((left, right) =>
                left.fret - right.fret || left.stringIndex - right.stringIndex
            );
            const cell = candidates[0].cell;
            cell.dataset.midi = String(midi);
        });

        container.appendChild(fretboard);
        return;
    }

    const keyboard = document.createElement('div');
    keyboard.className = 'piano-keyboard';
    const firstMidi = 0;
    const lastMidi = 127;
    const blackPitchClasses = new Set([1, 3, 6, 8, 10]);
    const whiteNotes = [];

    for (let midi = firstMidi; midi <= lastMidi; midi++) {
        if (!blackPitchClasses.has(midi % 12)) whiteNotes.push(midi);
    }

    whiteNotes.forEach(midi => {
        const key = document.createElement('div');
        key.className = 'piano-key piano-key-white';
        key.dataset.midi = String(midi);
        if (midi % 12 === 0) {
            const label = document.createElement('span');
            label.className = 'piano-key-label';
            label.textContent = noteNameFromMidi(midi);
            key.appendChild(label);
        }
        keyboard.appendChild(key);
    });

    for (let midi = firstMidi; midi <= lastMidi; midi++) {
        if (!blackPitchClasses.has(midi % 12)) continue;
        const key = document.createElement('div');
        key.className = 'piano-key piano-key-black';
        key.dataset.midi = String(midi);
        const precedingWhites = whiteNotes.filter(whiteMidi => whiteMidi < midi).length;
        key.style.left = `${((precedingWhites - 0.3) / whiteNotes.length) * 100}%`;
        key.style.width = `${(0.6 / whiteNotes.length) * 100}%`;
        keyboard.appendChild(key);
    }

    container.appendChild(keyboard);
}

function updateInstrumentVisualizer(playback, elapsed) {
    const previousElapsed = Number.isFinite(playback.lastVisualizerElapsed)
        ? playback.lastVisualizerElapsed
        : -0.001;
    const movingForward = elapsed >= previousElapsed;
    playback.lastVisualizerElapsed = elapsed;
    if (!playback.visualizerToggle.checked) return;

    const activeMidiNotes = new Set();
    const triggeredMidiNotes = new Set();
    playback.notes.forEach(note => {
        if (elapsed < 0) return;
        if (note.time <= elapsed && note.time + note.duration > elapsed) {
            activeMidiNotes.add(note.midi);
        }
        if (movingForward && note.time > previousElapsed && note.time <= elapsed) {
            triggeredMidiNotes.add(note.midi);
        }
    });

    const theme = playback.viewer.dataset.theme || 'dark';
    playback.visualizer.querySelectorAll('[data-midi]').forEach(key => {
        const midi = Number(key.dataset.midi);
        key.classList.toggle('is-active', activeMidiNotes.has(midi));
        key.style.setProperty('--note-color', getNoteColor(theme));
        if (triggeredMidiNotes.has(midi)) {
            key.classList.remove('is-triggered');
            void key.offsetWidth;
            key.classList.add('is-triggered');
        } else if (elapsed < 0) {
            key.classList.remove('is-triggered');
        }
    });
}

function initializeSheetAudioPlayer() {
    const sheetsContainer = document.querySelector('.sheets-container')
        || document.querySelector('.sheets-grid');
    if (!sheetsContainer) return;
    const sheetCards = document.querySelectorAll('.sheet-card');
    const insertionPoint = sheetsContainer.classList.contains('sheets-container')
        ? sheetsContainer
        : sheetCards.length
            ? sheetCards[sheetCards.length - 1]
            : sheetsContainer;

    const pageName = window.location.pathname.split('/').pop().replace(/\.html$/i, '');
    const firstViewer = document.querySelector('.pdf-viewer');
    const firstPdfUrl = firstViewer ? firstViewer.getAttribute('data-pdf') : '';
    const sheetBaseUrl = firstPdfUrl
        ? firstPdfUrl.replace(/_\((piano|guitar)\)_(dark|light|vintage)\.pdf$/i, '')
        : `../Sheets_Data/${pageName}`;
    const instruments = [
        {
            value: 'piano',
            label: 'Piano',
            available: Boolean(document.querySelector('.sheet-card[data-category="piano"] .pdf-viewer'))
        },
        {
            value: 'guitar',
            label: 'Guitar',
            available: Boolean(document.querySelector('.sheet-card[data-category="guitar"] .pdf-viewer'))
        },
        {
            value: 'vocal',
            label: 'Vocal',
            available: false
        }
    ];

    const audioContainer = document.createElement('section');
    audioContainer.className = 'sheet-audio-container';
    audioContainer.setAttribute('aria-labelledby', 'sheet-audio-title');

    const heading = document.createElement('h2');
    heading.id = 'sheet-audio-title';
    heading.textContent = 'Listen to the Sheet';

    const description = document.createElement('p');
    description.className = 'sheet-audio-description';
    description.textContent = 'Choose a piano or guitar recording. Page turns stay manual; score following and the instrument display are optional.';

    const controls = document.createElement('div');
    controls.className = 'sheet-audio-controls';

    const instrumentLabel = document.createElement('label');
    instrumentLabel.className = 'sheet-audio-instrument-control';
    instrumentLabel.textContent = 'Instrument';

    const instrumentSelect = document.createElement('select');
    instrumentSelect.className = 'sheet-audio-instrument-select';
    instrumentSelect.setAttribute('aria-label', 'Audio instrument');

    instruments.forEach(instrument => {
        const option = document.createElement('option');
        option.value = instrument.value;
        option.textContent = instrument.available
            ? instrument.label
            : `${instrument.label} (This isn't available)`;
        instrumentSelect.appendChild(option);
    });

    const playButton = document.createElement('button');
    playButton.className = 'sheet-audio-play-button';
    playButton.type = 'button';
    playButton.textContent = '▶ Play';

    const options = document.createElement('div');
    options.className = 'sheet-audio-options';
    const followLabel = document.createElement('label');
    followLabel.className = 'sheet-audio-option';
    const followToggle = document.createElement('input');
    followToggle.type = 'checkbox';
    followToggle.className = 'sheet-audio-follow-toggle';
    followLabel.append(followToggle, document.createTextNode('Follow notes on score'));

    const visualizerLabel = document.createElement('label');
    visualizerLabel.className = 'sheet-audio-option';
    const visualizerToggle = document.createElement('input');
    visualizerToggle.type = 'checkbox';
    visualizerToggle.className = 'sheet-audio-visualizer-toggle';
    visualizerLabel.append(visualizerToggle, document.createTextNode('Show keyboard / fretboard'));

    const visualizer = document.createElement('div');
    visualizer.className = 'instrument-visualizer';
    visualizer.hidden = true;

    const progressRow = document.createElement('div');
    progressRow.className = 'sheet-audio-progress-row';

    const progress = document.createElement('input');
    progress.type = 'range';
    progress.className = 'sheet-audio-progress';
    progress.min = 0;
    progress.max = 1;
    progress.step = 0.1;
    progress.value = 0;
    progress.disabled = true;
    progress.setAttribute('aria-label', 'Seek through audio');

    const progressLabel = document.createElement('span');
    progressLabel.className = 'sheet-audio-time';
    progressLabel.textContent = '00:00 / 00:00';

    const status = document.createElement('p');
    status.className = 'sheet-audio-status';
    status.setAttribute('aria-live', 'polite');

    instrumentLabel.appendChild(instrumentSelect);
    controls.append(instrumentLabel, playButton);
    options.append(followLabel, visualizerLabel);
    progressRow.append(progress, progressLabel);
    audioContainer.append(heading, description, controls, options, visualizer, progressRow, status);
    insertionPoint.insertAdjacentElement('afterend', audioContainer);

    let activeScoreViewer = null;
    let syncState = null;
    let scoreFollowRequest = 0;

    async function refreshScoreFollow(forceReload) {
        const requestId = ++scoreFollowRequest;
        if (activeScoreViewer && activeScoreViewer !== getInstrumentSheetViewer(instrumentSelect.value)) {
            activeScoreViewer.dataset.syncRequestId = `cancelled-${requestId}`;
            setScoreFollowVisible(activeScoreViewer, false);
        }

        const viewer = getInstrumentSheetViewer(instrumentSelect.value);
        activeScoreViewer = viewer;
        if (!followToggle.checked || !viewer) {
            if (viewer) {
                viewer.dataset.syncRequestId = `cancelled-${requestId}`;
                setScoreFollowVisible(viewer, false);
            }
            syncState = null;
            if (activeMidiPlayback && activeMidiPlayback.followToggle === followToggle) {
                clearSynchronizedScore(activeMidiPlayback.syncState);
                activeMidiPlayback.syncState = null;
            }
            return null;
        }

        setScoreFollowVisible(viewer, true);
        if (forceReload) {
            clearSynchronizedScore(syncState);
            syncState = null;
            if (activeMidiPlayback && activeMidiPlayback.followToggle === followToggle) {
                activeMidiPlayback.syncState = null;
            }
        }
        status.textContent = 'Loading synchronized score…';
        try {
            const loadedState = await loadScoreSync(
                viewer,
                instrumentSelect.value,
                viewer.dataset.theme || 'dark',
                Boolean(forceReload)
            );
            if (requestId !== scoreFollowRequest || !loadedState) return null;
            syncState = loadedState;
            if (activeMidiPlayback && activeMidiPlayback.followToggle === followToggle) {
                activeMidiPlayback.syncState = syncState;
                updateMidiProgress(activeMidiPlayback);
            }
            status.textContent = `${instrumentSelect.value === 'guitar' ? 'Guitar' : 'Piano'} score following is ready.`;
            return syncState;
        } catch (error) {
            if (requestId !== scoreFollowRequest) return null;
            followToggle.checked = false;
            setScoreFollowVisible(viewer, false);
            syncState = null;
            status.textContent = `Score following unavailable: ${error.message}`;
            if (activeMidiPlayback && activeMidiPlayback.followToggle === followToggle) {
                clearSynchronizedScore(activeMidiPlayback.syncState);
                activeMidiPlayback.syncState = null;
            }
            return null;
        }
    }

    document.querySelectorAll('.sheet-card .pdf-viewer').forEach(viewer => {
        viewer.addEventListener('scorethemechange', () => {
            if (followToggle.checked && viewer === getInstrumentSheetViewer(instrumentSelect.value)) {
                refreshScoreFollow(false);
            }
        });
    });

    function updateInstrument() {
        if (activeMidiPlayback) stopMidiPlayback('Playback stopped.');

        const selectedInstrument = instruments.find(
            instrument => instrument.value === instrumentSelect.value
        );
        const available = selectedInstrument && selectedInstrument.available;
        playButton.disabled = !available;
        playButton.textContent = '▶ Play';
        progress.value = 0;
        progress.max = 1;
        progress.disabled = true;
        progressLabel.textContent = '00:00 / 00:00';
        status.textContent = available
            ? `${selectedInstrument.label} MIDI is ready.`
            : `${selectedInstrument ? selectedInstrument.label : 'This option'} isn't available.`;

        showInstrumentSheet(instrumentSelect.value);
        const hasInstrumentVisualizer = selectedInstrument
            && selectedInstrument.available
            && (selectedInstrument.value === 'piano' || selectedInstrument.value === 'guitar');
        visualizerToggle.disabled = !hasInstrumentVisualizer;
        followToggle.disabled = !getInstrumentSheetViewer(instrumentSelect.value);
        if (hasInstrumentVisualizer) {
            renderInstrumentVisualizer(visualizer, instrumentSelect.value);
            visualizer.hidden = !visualizerToggle.checked;
        } else {
            visualizer.replaceChildren();
            visualizer.hidden = true;
        }
        refreshScoreFollow(false);
    }

    document.querySelectorAll('.filter-btn[data-filter="piano"], .filter-btn[data-filter="guitar"]')
        .forEach(filterButton => {
            filterButton.addEventListener('click', () => {
                const instrument = filterButton.dataset.filter;
                const available = instruments.some(
                    item => item.value === instrument && item.available
                );
                if (available && instrumentSelect.value !== instrument) {
                    instrumentSelect.value = instrument;
                    updateInstrument();
                }
            });
        });

    instrumentSelect.addEventListener('change', updateInstrument);
    followToggle.addEventListener('change', () => refreshScoreFollow(false));
    visualizerToggle.addEventListener('change', () => {
        visualizer.hidden = !visualizerToggle.checked;
        if (visualizerToggle.checked) {
            renderInstrumentVisualizer(visualizer, instrumentSelect.value);
            if (activeMidiPlayback && activeMidiPlayback.visualizer === visualizer) {
                updateInstrumentVisualizer(
                    activeMidiPlayback,
                    Math.max(0, activeMidiPlayback.audioContext.currentTime - activeMidiPlayback.startTime)
                );
            }
        }
    });
    progress.addEventListener('input', () => {
        const playback = activeMidiPlayback;
        if (!playback || playback.progress !== progress) return;

        playback.isSeeking = true;
        progressLabel.textContent =
            `${formatMidiTime(Number(progress.value))} / ${formatMidiTime(playback.duration)}`;
    });
    progress.addEventListener('change', () => {
        const playback = activeMidiPlayback;
        if (!playback || playback.progress !== progress) return;

        playback.isSeeking = false;
        seekMidiPlayback(playback, Number(progress.value));
    });
    playButton.addEventListener('click', async () => {
        if (activeMidiPlayback && activeMidiPlayback.button === playButton) {
            stopMidiPlayback('Playback stopped.');
            return;
        }

        const selectedInstrument = instruments.find(
            instrument => instrument.value === instrumentSelect.value
        );
        if (!selectedInstrument || !selectedInstrument.available) {
            status.textContent = `${selectedInstrument ? selectedInstrument.label : 'This option'} isn't available.`;
            return;
        }

        if (followToggle.checked && !syncState) {
            await refreshScoreFollow(false);
            if (followToggle.checked && !syncState) return;
        }

        startMidiPlayback(
            `${sheetBaseUrl}_(${selectedInstrument.value}).mid`,
            {
                button: playButton,
                instrumentSelect,
                progress,
                progressLabel,
                status,
                viewer: getInstrumentSheetViewer(selectedInstrument.value),
                followToggle,
                syncState,
                visualizer,
                visualizerToggle
            }
        );
    });

    const firstAvailableInstrument = instruments.find(instrument => instrument.available);
    instrumentSelect.value = firstAvailableInstrument
        ? firstAvailableInstrument.value
        : instruments[0].value;
    updateInstrument();
}

function formatMidiTime(seconds) {
    const totalSeconds = Math.floor(Math.max(0, seconds));
    const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
    const remainingSeconds = String(totalSeconds % 60).padStart(2, '0');
    return `${minutes}:${remainingSeconds}`;
}

function updateMidiProgress(playback) {
    if (playback.isSeeking) return;

    const elapsed = Math.min(
        Math.max(
            playback.audioContext.currentTime - playback.startTime + midiScheduleLeadSeconds,
            0
        ),
        playback.duration
    );
    playback.progress.value = elapsed;
    playback.progressLabel.textContent =
        `${formatMidiTime(elapsed)} / ${formatMidiTime(playback.duration)}`;
    updateInstrumentVisualizer(playback, elapsed);
    if (playback.followToggle.checked && playback.syncState) {
        updateSynchronizedScore(playback.syncState, elapsed);
    }
}

function updateSynchronizedScore(scoreState, elapsed) {
    const activeEvents = scoreState.events.filter(
        event => event.start <= elapsed && event.end + 0.35 > elapsed
    );
    const pageNumber = Number(scoreState.viewer.dataset.currentPage) || 1;
    if (!attachScoreOverlay(scoreState, pageNumber)) return;
    const currentPageIndex = scoreState.currentPageIndex;
    const activeEventIds = new Set();

    activeEvents.forEach(event => {
        const eventId = String(event.id);
        const nodes = (scoreState.eventNodes.get(eventId) || [])
            .filter(node => node.pageIndex === currentPageIndex);
        if (!nodes.length) return;
        activeEventIds.add(eventId);

        if (!scoreState.markers.has(eventId)) {
            const noteNode = nodes.reduce((smallest, candidate) => {
                const bounds = candidate.element.getBBox();
                const area = bounds.width * bounds.height;
                return !smallest || area < smallest.area
                    ? { element: candidate.element, area }
                    : smallest;
            }, null);
            noteNode.element.classList.add('score-note-glow');
            noteNode.element.style.setProperty(
                '--score-note-color',
                getNoteColor(scoreState.container.dataset.theme)
            );
            scoreState.markers.set(eventId, noteNode.element);
        }
    });

    scoreState.markers.forEach((note, eventId) => {
        if (!activeEventIds.has(eventId)) {
            note.classList.remove('score-note-glow');
            note.style.removeProperty('--score-note-color');
            scoreState.markers.delete(eventId);
        }
    });
    scoreState.activeEventIds = activeEventIds;
}

function clearSynchronizedScore(scoreState) {
    if (!scoreState) return;
    scoreState.markers.forEach(note => {
        note.classList.remove('score-note-glow');
        note.style.removeProperty('--score-note-color');
    });
    scoreState.markers.clear();
    scoreState.activeEventIds.clear();
}

function scheduleMidiNotes(playback, position) {
    playback.instrument.stop();
    playback.startTime = playback.audioContext.currentTime + midiScheduleLeadSeconds - position;

    playback.notes.forEach(note => {
        const noteEnd = note.time + note.duration;
        if (noteEnd <= position) return;

        const noteStart = Math.max(note.time, position);
        playback.instrument.start({
            note: note.midi,
            time: playback.startTime + noteStart,
            duration: noteEnd - noteStart,
            velocity: Math.round(note.velocity * 127)
        });
    });

    window.clearTimeout(playback.timeout);
    playback.timeout = window.setTimeout(
        () => {
            if (activeMidiPlayback === playback) {
                stopMidiPlayback('Playback finished.');
            }
        },
        Math.max(playback.duration - position, 0) * 1000 + 500
    );
    updateMidiProgress(playback);
}

function seekMidiPlayback(playback, position) {
    const seekPosition = Math.min(Math.max(position, 0), playback.duration);
    playback.progress.value = seekPosition;
    playback.progressLabel.textContent =
        `${formatMidiTime(seekPosition)} / ${formatMidiTime(playback.duration)}`;
    playback.lastVisualizerElapsed = seekPosition - 0.001;
    scheduleMidiNotes(playback, seekPosition);
}

function loadMidiLibraries() {
    if (!midiLibrariesPromise) {
        midiLibrariesPromise = Promise.all([
            import(midiModuleUrl),
            import(soundfontModuleUrl)
        ]);
    }
    return midiLibrariesPromise;
}

function stopMidiPlayback(statusMessage) {
    if (!activeMidiPlayback) return;

    const playback = activeMidiPlayback;
    activeMidiPlayback = null;
    window.clearTimeout(playback.timeout);
    window.clearInterval(playback.progressInterval);
    updateMidiProgress(playback);
    clearSynchronizedScore(playback.syncState);
    updateInstrumentVisualizer(playback, -1);
    if (statusMessage === 'Playback finished.') {
        playback.progress.value = playback.duration;
    }
    playback.progress.disabled = true;
    playback.instrument.dispose();
    playback.audioContext.close().catch(error => {
        console.error('Error closing MIDI audio context:', error);
    });
    playback.button.textContent = '▶ Play';
    playback.button.disabled = false;
    playback.instrumentSelect.disabled = false;
    playback.status.textContent = statusMessage;
}

async function startMidiPlayback(midiUrl, controls) {
    if (pendingMidiButton) return;
    const {
        button,
        instrumentSelect,
        progress,
        progressLabel,
        status,
        viewer,
        followToggle,
        syncState,
        visualizer,
        visualizerToggle
    } = controls;
    pendingMidiButton = button;
    stopMidiPlayback('Playback stopped.');
    button.disabled = true;
    instrumentSelect.disabled = true;
    progress.disabled = true;
    progress.value = 0;
    progress.max = 1;
    progressLabel.textContent = '00:00 / 00:00';
    button.textContent = 'Loading MIDI...';
    status.textContent = 'Loading MIDI playback...';

    let audioContext;
    let instrument;

    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
            throw new Error('This browser does not support Web Audio.');
        }

        audioContext = new AudioContextClass();
        await audioContext.resume();

        const [midiModule, soundfontModule] = await loadMidiLibraries();
        const response = await fetch(midiUrl);
        if (!response.ok) {
            throw new Error(`Failed to load MIDI file (${response.status}).`);
        }
        const midi = new midiModule.Midi(await response.arrayBuffer());
        const notes = midi.tracks.flatMap(track => track.notes);
        if (!notes.length) throw new Error('The MIDI file contains no playable notes.');
        renderInstrumentVisualizer(visualizer, instrumentSelect.value);
        const duration = notes.reduce(
            (lastNoteEnd, note) => Math.max(lastNoteEnd, note.time + note.duration),
            Math.max(midi.duration, 0.1)
        );
        progress.min = 0;
        progress.max = duration;
        progress.step = 0.1;

        const selectedInstrument = instrumentSelect.value === 'guitar'
            ? 'acoustic_guitar_nylon'
            : 'acoustic_grand_piano';
        instrument = soundfontModule.Soundfont(audioContext, {
            instrument: selectedInstrument,
            notesToLoad: { notes: [...new Set(notes.map(note => note.midi))] }
        });
        status.textContent = `Loading sampled ${instrumentSelect.value} sounds...`;
        await instrument.ready;

        const playback = {
            audioContext,
            instrument,
            startTime: 0,
            notes,
            button,
            instrumentSelect,
            progress,
            progressLabel,
            status,
            duration,
            viewer,
            followToggle,
            syncState,
            visualizer,
            visualizerToggle,
            isSeeking: false,
            lastVisualizerElapsed: -0.001,
            timeout: null,
            progressInterval: null
        };
        activeMidiPlayback = playback;
        progress.disabled = false;
        scheduleMidiNotes(playback, 0);
        button.textContent = '■ Stop';
        status.textContent = 'Playing MIDI.';
        playback.progressInterval = window.setInterval(
            () => updateMidiProgress(playback),
            100
        );
    } catch (error) {
        console.error('Error playing MIDI:', error);
        if (instrument) instrument.dispose();
        if (audioContext && audioContext.state !== 'closed') {
            await audioContext.close().catch(closeError => {
                console.error('Error closing MIDI audio context:', closeError);
            });
        }
        button.textContent = '▶ Play';
        status.textContent = `Unable to play MIDI: ${error.message}`;
    } finally {
        if (pendingMidiButton === button) pendingMidiButton = null;
        button.disabled = false;
        instrumentSelect.disabled = false;
    }
}

function initializeMusicNotes() {
    if (document.querySelector('.music-notes-container')) return;

    const container = document.createElement('div');
    container.className = 'music-notes-container';
    container.setAttribute('aria-hidden', 'true');
    container.innerHTML = `
        <span class="note note-1">♫</span>
        <span class="note note-2">♩</span>
        <span class="note note-3">♭</span>
        <span class="note note-4">♬</span>
        <span class="note note-5">𝄞</span>
    `;
    document.body.appendChild(container);
}

function initializeSheetFilters() {
    const filterButtons = document.querySelectorAll('.filter-btn');
    const sheetCards = document.querySelectorAll('.sheet-card');
    const activeFilter = document.querySelector('.filter-btn.active');

    if (activeFilter) {
        const activeCategory = activeFilter.getAttribute('data-filter');
        sheetCards.forEach(card => {
            if (card.getAttribute('data-category') !== activeCategory) {
                card.classList.add('hide');
            }
        });
    }

    filterButtons.forEach(button => {
        button.addEventListener('click', () => {
            filterButtons.forEach(filterButton => filterButton.classList.remove('active'));
            button.classList.add('active');

            const filterValue = button.getAttribute('data-filter');
            sheetCards.forEach(card => {
                card.classList.toggle('hide', card.getAttribute('data-category') !== filterValue);
            });
        });
    });
}

function initializeHeader() {
    if (!document.querySelector('link[href*="font-awesome"]')) {
        const fontAwesome = document.createElement('link');
        fontAwesome.rel = 'stylesheet';
        fontAwesome.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css';
        document.head.appendChild(fontAwesome);
    }

    const isSheetPage = /\/sheets\//i.test(window.location.pathname);
    const basePath = isSheetPage ? '../' : '';
    const fileName = window.location.pathname.split('/').pop().toLowerCase();
    const activePage = fileName === 'about.html'
        ? 'about'
        : fileName === 'index.html' || !fileName
            ? 'home'
            : 'sheets';
    const contactUrl = 'https://wa.me/201212405466?text=Hi%20TEKA,%20I%20came%20from%20The%20Musician%20website!';
    const nav = document.createElement('nav');
    nav.className = 'site-nav';
    nav.innerHTML = `
        <div class="site-nav-inner">
            <a href="${basePath}index.html" class="site-brand">
                <span class="site-brand-clef" aria-hidden="true">𝄞</span>
                <span class="site-brand-word">TEKA <span class="site-brand-music">MUSIC</span><span class="site-brand-note" aria-hidden="true">♪</span></span>
            </a>
            <div class="site-nav-links">
                <a href="${basePath}index.html" data-page="home">Home</a>
                <a href="${basePath}sheets.html" data-page="sheets">Sheet Music</a>
                <a href="${basePath}about.html" data-page="about">About</a>
            </div>
            <a href="${contactUrl}" target="_blank" rel="noopener noreferrer" class="site-nav-cta">
                <i class="fa-brands fa-whatsapp" aria-hidden="true"></i>
                <span>Order Custom Score</span>
            </a>
            <button class="site-nav-toggle" type="button" aria-label="Toggle Navigation" aria-expanded="false" aria-controls="site-mobile-menu">
                <i class="fa-solid fa-bars" aria-hidden="true"></i>
            </button>
        </div>
        <div class="site-nav-mobile" id="site-mobile-menu">
            <a href="${basePath}index.html" data-page="home">Home</a>
            <a href="${basePath}sheets.html" data-page="sheets">Sheet Music</a>
            <a href="${basePath}about.html" data-page="about">About</a>
            <a href="${contactUrl}" target="_blank" rel="noopener noreferrer" class="site-nav-mobile-cta">
                <i class="fa-brands fa-whatsapp" aria-hidden="true"></i>
                Chat on WhatsApp
            </a>
        </div>
    `;

    nav.querySelectorAll(`[data-page="${activePage}"]`).forEach(link => {
        link.setAttribute('aria-current', 'page');
    });

    const existingHeader = document.querySelector('.header');
    if (existingHeader) {
        existingHeader.replaceWith(nav);
    } else {
        document.body.prepend(nav);
    }

    const spacer = document.createElement('div');
    spacer.className = 'site-nav-spacer';
    spacer.setAttribute('aria-hidden', 'true');
    nav.insertAdjacentElement('afterend', spacer);

    const menuButton = nav.querySelector('.site-nav-toggle');
    const mobileMenu = nav.querySelector('.site-nav-mobile');
    menuButton.addEventListener('click', () => {
        const isOpen = mobileMenu.classList.toggle('is-open');
        menuButton.setAttribute('aria-expanded', String(isOpen));
    });

    mobileMenu.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => {
            mobileMenu.classList.remove('is-open');
            menuButton.setAttribute('aria-expanded', 'false');
        });
    });
}

document.addEventListener('DOMContentLoaded', () => {
    initializeMusicNotes();
    initializeHeader();
    initializeSheetFilters();
    initializeSheetMediaControls();
    initializePdfViewers();

    const year = document.getElementById('year');
    if (year) year.textContent = new Date().getFullYear();
});
