// ---- Board layout -------------------------------------------------------
// The outer track has 52 squares, numbered clockwise. Each entry is [row, col]
// on the 15x15 grid.
const TRACK = [
    [6,0],[6,1],[6,2],[6,3],[6,4],[6,5],
    [5,6],[4,6],[3,6],[2,6],[1,6],[0,6],
    [0,7],
    [0,8],[1,8],[2,8],[3,8],[4,8],[5,8],
    [6,9],[6,10],[6,11],[6,12],[6,13],[6,14],
    [7,14],
    [8,14],[8,13],[8,12],[8,11],[8,10],[8,9],
    [9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
    [14,7],
    [14,6],[13,6],[12,6],[11,6],[10,6],[9,6],
    [8,5],[8,4],[8,3],[8,2],[8,1],[8,0],
    [7,0]
];

// Track index where each colour enters the board
const START = { red: 0, yellow: 26 };

// Home lanes, leading into the centre (only the two players in this game)
const LANE = {
    red:    [[7,1],[7,2],[7,3],[7,4],[7,5]],
    yellow: [[7,13],[7,12],[7,11],[7,10],[7,9]]
};

// Lanes for the unused green and blue arms, drawn for the look of a full board
const LANE_DRAW = {
    green: [[1,7],[2,7],[3,7],[4,7],[5,7]],
    blue:  [[13,7],[12,7],[11,7],[10,7],[9,7]]
};

// Start squares of all four colours, coloured on the board
const START_CELLS = { 0: 'red', 13: 'green', 26: 'yellow', 39: 'blue' };

// Start squares are safe: no capture happens there
const SAFE = new Set([0, 13, 26, 39]);

const HOME = 58;          // progress value when a piece reaches the centre

// Progress meaning: 0 = yard, 1-52 = track, 53-57 = home lane, 58 = home

// Which of the 9 cells of a die face hold a pip (0-8, row by row)
const PIPS = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8]
};

// ---- DOM ----------------------------------------------------------------
const board = document.getElementById('board');
const player1 = document.getElementById('player1');
const player2 = document.getElementById('player2');
const score1 = document.getElementById('score1');
const score2 = document.getElementById('score2');
const roundText = document.getElementById('round');
const message = document.getElementById('message');
const rollBtn = document.getElementById('rollBtn');
const restartBtn = document.getElementById('restartBtn');

// Build the 15x15 grid of cells
const cellEls = new Map();
for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        el.style.gridRow = r + 1;
        el.style.gridColumn = c + 1;
        board.appendChild(el);
        cellEls.set(`${r},${c}`, el);
    }
}

function cellAt(r, c) {
    return cellEls.get(`${r},${c}`);
}

TRACK.forEach(([r, c]) => cellAt(r, c).classList.add('track'));

Object.entries(START_CELLS).forEach(([idx, color]) => {
    const [r, c] = TRACK[Number(idx)];
    cellAt(r, c).classList.add('start', `start-${color}`);
});

['red', 'yellow'].forEach((color) => {
    LANE[color].forEach(([r, c]) => cellAt(r, c).classList.add('lane', `lane-${color}`));
});
Object.entries(LANE_DRAW).forEach(([color, cells]) => {
    cells.forEach(([r, c]) => cellAt(r, c).classList.add('lane', `lane-${color}`));
});

// Yards in the four corners, each with four slots for tokens
const slots = {};
['red', 'green', 'yellow', 'blue'].forEach((color) => {
    const yard = document.createElement('div');
    yard.className = `yard yard-${color}`;
    const inner = document.createElement('div');
    inner.className = 'yard-inner';
    slots[color] = [];
    for (let i = 0; i < 4; i++) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        inner.appendChild(slot);
        slots[color].push(slot);
    }
    yard.appendChild(inner);
    board.appendChild(yard);
});

const homeZone = document.createElement('div');
homeZone.className = 'home';
board.appendChild(homeZone);

// ---- Game state ---------------------------------------------------------
let pieces;      // { red: [p0..p3], yellow: [p0..p3] }
let turn;        // 'red' (you) or 'yellow' (computer)
let rolled;      // has the player rolled and not yet moved
let dice;        // current die value, or null
let round;
let gameOver;
let timer = null;

function newState() {
    pieces = { red: [0, 0, 0, 0], yellow: [0, 0, 0, 0] };
    turn = 'red';
    rolled = false;
    dice = null;
    round = 1;
    gameOver = false;
    clearTimeout(timer);
}

// ---- Rules helpers ------------------------------------------------------
function randDie() {
    return Math.floor(Math.random() * 6) + 1;
}

// Track index of a piece at a given progress (1-52)
function absIndex(color, progress) {
    return (START[color] + progress - 1) % 52;
}

// [row, col] of a piece, or null if it is in the yard or home
function posOf(color, progress) {
    if (progress <= 0) return null;
    if (progress <= 52) return TRACK[absIndex(color, progress)];
    if (progress <= 57) return LANE[color][progress - 53];
    return null;
}

// Which pieces can move with this roll
function legalIndices(color, d) {
    return pieces[color]
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => (p === 0 ? d === 6 : p + d <= HOME))
        .map(({ i }) => i);
}

// Opponent pieces that would be sent home if `color` lands on progress np
function captureTargets(color, np) {
    const abs = absIndex(color, np);
    const hits = [];
    Object.keys(pieces).forEach((other) => {
        if (other === color) return;
        pieces[other].forEach((q, j) => {
            if (q >= 1 && q <= 52 && absIndex(other, q) === abs) hits.push([other, j]);
        });
    });
    return hits;
}

function wouldCapture(color, i, d) {
    const p = pieces[color][i];
    const np = p === 0 ? 1 : p + d;
    if (np < 1 || np > 52) return false;
    if (SAFE.has(absIndex(color, np))) return false;
    return captureTargets(color, np).length > 0;
}

// Move a piece and return how many opponent pieces were sent home
function applyMove(color, i, d) {
    const p = pieces[color][i];
    const np = p === 0 ? 1 : p + d;
    pieces[color][i] = np;

    let hits = [];
    if (np >= 1 && np <= 52 && !SAFE.has(absIndex(color, np))) {
        hits = captureTargets(color, np);
    }
    hits.forEach(([other, j]) => { pieces[other][j] = 0; });
    return hits.length;
}

// Computer picks: capture first, then leave the yard, then the most advanced piece
function chooseComputer(color, d, legal) {
    const capture = legal.find((i) => wouldCapture(color, i, d));
    if (capture !== undefined) return capture;

    if (d === 6) {
        const fromYard = legal.find((i) => pieces[color][i] === 0);
        if (fromYard !== undefined) return fromYard;
    }

    return legal.reduce((best, i) => (pieces[color][i] > pieces[color][best] ? i : best), legal[0]);
}

function homeCount(color) {
    return pieces[color].filter((p) => p === HOME).length;
}

function isHumanMovable(i) {
    return !gameOver && turn === 'red' && rolled && dice !== null &&
        legalIndices('red', dice).includes(i);
}

// ---- Dice ---------------------------------------------------------------
// Draw a die face showing `value`, or an empty die when value is null
function drawDie(el, value) {
    el.innerHTML = '';
    if (value == null) {
        el.removeAttribute('role');
        el.removeAttribute('aria-label');
        return;
    }
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', `Die showing ${value}`);

    const face = document.createElement('div');
    face.className = 'face';
    for (let k = 0; k < 9; k++) {
        const pip = document.createElement('span');
        pip.className = PIPS[value].includes(k) ? 'pip on' : 'pip';
        face.appendChild(pip);
    }
    el.appendChild(face);
}

const spinners = new Map();

function stopSpin(el) {
    clearInterval(spinners.get(el));
    spinners.delete(el);
    el.classList.remove('rolling');
}

// Shake the die through a few random faces, then settle on `value`
function rollDie(el, value) {
    stopSpin(el);
    el.classList.add('rolling');
    let ticks = 0;
    const id = setInterval(() => {
        ticks++;
        if (ticks < 6) {
            drawDie(el, randDie());
            return;
        }
        stopSpin(el);
        drawDie(el, value);
    }, 60);
    spinners.set(el, id);
}

function resetDie(el) {
    stopSpin(el);
    drawDie(el, null);
}

// ---- Rendering ----------------------------------------------------------
function setMessage(text) {
    message.innerText = text;
}

function render() {
    board.querySelectorAll('.token').forEach((t) => t.remove());

    ['red', 'yellow'].forEach((color) => {
        pieces[color].forEach((p, i) => {
            const movable = color === 'red' && isHumanMovable(i);
            const token = document.createElement('button');
            token.className = `token token-${color}` + (movable ? ' movable' : '');
            token.dataset.index = i;
            token.disabled = !movable;
            token.setAttribute('aria-label', `${color === 'red' ? 'Your' : 'Computer'} piece ${i + 1}`);

            if (p === 0) {
                slots[color][i].appendChild(token);
                return;
            }
            const rc = posOf(color, p);
            if (rc) cellAt(rc[0], rc[1]).appendChild(token);
        });
    });

    // Shrink tokens when two or more share a square
    cellEls.forEach((cell) => {
        const tokens = cell.querySelectorAll('.token');
        if (tokens.length > 1) tokens.forEach((t) => t.classList.add('stack'));
    });
}

function updateScores() {
    score1.innerText = homeCount('red');
    score2.innerText = homeCount('yellow');
}

function updateButtons() {
    rollBtn.disabled = gameOver || turn !== 'red' || rolled;
}

function refresh() {
    render();
    updateScores();
    updateButtons();
}

// ---- Turn flow ----------------------------------------------------------
function rollHuman() {
    if (gameOver || turn !== 'red' || rolled) return;

    dice = randDie();
    rolled = true;
    rollDie(player1, dice);

    if (legalIndices('red', dice).length === 0) {
        setMessage(`You rolled ${dice}. No moves, so the turn passes.`);
        endTurn();
        return;
    }

    setMessage(dice === 6
        ? 'You rolled a 6. Pick a piece to move.'
        : `You rolled ${dice}. Pick a piece to move.`);
    refresh();
}

function humanMove(i) {
    const hits = applyMove('red', i, dice);
    afterMove('red', dice, hits);
}

function computerPlay() {
    if (gameOver) return;

    const d = randDie();
    rollDie(player2, d);

    const legal = legalIndices('yellow', d);
    if (legal.length === 0) {
        setMessage(`Computer rolled ${d}. No moves.`);
        timer = setTimeout(endTurn, 900);
        return;
    }

    setMessage(`Computer rolled ${d}.`);
    timer = setTimeout(() => {
        const i = chooseComputer('yellow', d, legal);
        const hits = applyMove('yellow', i, d);
        afterMove('yellow', d, hits);
    }, 900);
}

function afterMove(color, d, hits) {
    if (hits > 0) {
        setMessage(color === 'red'
            ? 'You sent a computer piece back to its yard!'
            : 'Computer sent one of your pieces back to the yard!');
    }

    if (pieces[color].every((p) => p === HOME)) {
        return finish(color);
    }

    if (color === 'red') {
        if (d === 6) {
            // A six gives another roll
            rolled = false;
            dice = null;
            if (!hits) setMessage('You rolled a 6 and roll again.');
            refresh();
        } else {
            endTurn();
        }
        return;
    }

    // Computer
    updateScores();
    render();
    if (d === 6) {
        timer = setTimeout(computerPlay, 900);
    } else {
        endTurn();
    }
}

function endTurn() {
    rolled = false;
    dice = null;
    if (gameOver) return;

    if (turn === 'red') {
        turn = 'yellow';
        refresh();
        timer = setTimeout(computerPlay, 900);
    } else {
        turn = 'red';
        round++;
        roundText.innerText = `Round: ${round}`;
        setMessage('Your turn. Roll the dice.');
        refresh();
    }
}

function finish(color) {
    gameOver = true;
    clearTimeout(timer);
    setMessage(color === 'red'
        ? 'All four of your pieces are home. You win!'
        : 'The computer got all four pieces home. Computer wins.');
    roundText.innerText = 'Game over';
    refresh();
}

function restartGame() {
    newState();
    resetDie(player1);
    resetDie(player2);
    roundText.innerText = 'Round: 1';
    setMessage('Roll the dice to start.');
    refresh();
}

// ---- Events -------------------------------------------------------------
rollBtn.addEventListener('click', rollHuman);
restartBtn.addEventListener('click', restartGame);

board.addEventListener('click', (event) => {
    const token = event.target.closest('.token');
    if (!token || token.disabled) return;

    const i = Number(token.dataset.index);
    if (!isHumanMovable(i)) return;
    humanMove(i);
});

// ---- Start --------------------------------------------------------------
newState();
refresh();
setMessage('Roll the dice to start.');
