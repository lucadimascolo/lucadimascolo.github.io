// Dotted topographic contour background using Simplex noise + Marching squares
(function () {
    const canvas = document.getElementById('contours');
    const ctx = canvas.getContext('2d');

    const CELL = 7;
    const LEVELS = 40;
    const DOT_COLOR = 'rgba(255, 255, 255, 0.2)';
    const DOT_RADIUS = 1;
    const DOT_SPACING = 7;
    const BG_COLOR = '#171717';
    const Z_SPEED = 0.0000015;
    const FRAME_INTERVAL = 80; // ~12 fps

    let cols, rows, zOff = 0, lastFrame = 0;

    // --- Simplex noise (2D/3D) ---
    const F3 = 1 / 3, G3 = 1 / 6;
    const grad3 = [
        [1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],
        [1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],
        [0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]
    ];
    const perm = new Uint8Array(512);
    (function () {
        const p = new Uint8Array(256);
        for (let i = 0; i < 256; i++) p[i] = i;
        for (let i = 255; i > 0; i--) {
            const j = (Math.random() * (i + 1)) | 0;
            const t = p[i]; p[i] = p[j]; p[j] = t;
        }
        for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    })();

    function dot3(g, x, y, z) { return g[0]*x + g[1]*y + g[2]*z; }

    function noise3D(x, y, z) {
        const s = (x + y + z) * F3;
        const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s);
        const t = (i + j + k) * G3;
        const X0 = x - (i - t), Y0 = y - (j - t), Z0 = z - (k - t);
        let i1, j1, k1, i2, j2, k2;
        if (X0 >= Y0) {
            if (Y0 >= Z0) { i1=1;j1=0;k1=0;i2=1;j2=1;k2=0; }
            else if (X0 >= Z0) { i1=1;j1=0;k1=0;i2=1;j2=0;k2=1; }
            else { i1=0;j1=0;k1=1;i2=1;j2=0;k2=1; }
        } else {
            if (Y0 < Z0) { i1=0;j1=0;k1=1;i2=0;j2=1;k2=1; }
            else if (X0 < Z0) { i1=0;j1=1;k1=0;i2=0;j2=1;k2=1; }
            else { i1=0;j1=1;k1=0;i2=1;j2=1;k2=0; }
        }
        const x1=X0-i1+G3, y1=Y0-j1+G3, z1=Z0-k1+G3;
        const x2=X0-i2+2*G3, y2=Y0-j2+2*G3, z2=Z0-k2+2*G3;
        const x3=X0-1+3*G3, y3=Y0-1+3*G3, z3=Z0-1+3*G3;
        const ii=i&255, jj=j&255, kk=k&255;
        let n = 0;
        let t0 = 0.6 - X0*X0 - Y0*Y0 - Z0*Z0;
        if (t0 > 0) { t0 *= t0; n += t0*t0 * dot3(grad3[perm[ii+perm[jj+perm[kk]]]%12], X0, Y0, Z0); }
        let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1;
        if (t1 > 0) { t1 *= t1; n += t1*t1 * dot3(grad3[perm[ii+i1+perm[jj+j1+perm[kk+k1]]]%12], x1, y1, z1); }
        let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2;
        if (t2 > 0) { t2 *= t2; n += t2*t2 * dot3(grad3[perm[ii+i2+perm[jj+j2+perm[kk+k2]]]%12], x2, y2, z2); }
        let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3;
        if (t3 > 0) { t3 *= t3; n += t3*t3 * dot3(grad3[perm[ii+1+perm[jj+1+perm[kk+1]]]%12], x3, y3, z3); }
        return 32 * n; // range ~ [-1, 1]
    }

    // --- Resize ---
    function resize() {
        const dpr = window.devicePixelRatio;
        canvas.width = window.innerWidth * dpr;
        canvas.height = window.innerHeight * dpr;
        ctx.scale(dpr, dpr);
        cols = Math.ceil(window.innerWidth / CELL) + 1;
        rows = Math.ceil(window.innerHeight / CELL) + 1;
    }

    // --- Build noise field ---
    function buildField(z) {
        const field = new Float32Array(cols * rows);
        const scale = 0.0006;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const v = noise3D(c * CELL * scale, r * CELL * scale, z);
                field[r * cols + c] = (v + 1) * 0.5; // normalize to [0, 1]
            }
        }
        return field;
    }

    // --- Marching squares ---
    // Cell edges (0 top, 1 right, 2 bottom, 3 left) joined by the contour, in pairs,
    // indexed by which corners are above the threshold (tl 8, tr 4, br 2, bl 1)
    const SEGMENTS = [
        [], [2,3], [1,2], [1,3], [0,1], [0,3,1,2], [0,2], [0,3],
        [3,0], [2,0], [3,2,0,1], [1,0], [3,1], [1,2], [2,3], []
    ];

    // Map each crossed grid edge to the crossed edges it connects to.
    // Edge 2n runs right from grid node n, edge 2n+1 runs down from it.
    function linkEdges(field, threshold) {
        const links = new Map();
        const link = (a, b) => links.has(a) ? links.get(a).push(b) : links.set(a, [b]);
        for (let r = 0; r < rows - 1; r++) {
            for (let c = 0; c < cols - 1; c++) {
                const n = r * cols + c;
                const idx =
                    (field[n] >= threshold ? 8 : 0) |
                    (field[n + 1] >= threshold ? 4 : 0) |
                    (field[n + cols + 1] >= threshold ? 2 : 0) |
                    (field[n + cols] >= threshold ? 1 : 0);
                if (idx === 0 || idx === 15) continue;

                const edges = [2 * n, 2 * n + 3, 2 * (n + cols), 2 * n + 1];
                const seg = SEGMENTS[idx];
                for (let s = 0; s < seg.length; s += 2) {
                    link(edges[seg[s]], edges[seg[s + 1]]);
                    link(edges[seg[s + 1]], edges[seg[s]]);
                }
            }
        }
        return links;
    }

    // Join the linked edges into continuous lines, so dots can be evenly spaced along them
    function traceLines(field, threshold) {
        const links = linkEdges(field, threshold);
        const lines = [];

        function point(edge) {
            const n = edge >> 1, down = edge & 1;
            const t = (threshold - field[n]) / (field[n + (down ? cols : 1)] - field[n]);
            const c = n % cols, r = (n - c) / cols;
            return down ? [c * CELL, (r + t) * CELL] : [(c + t) * CELL, r * CELL];
        }

        function trace(edge, closed) {
            const points = [];
            while (edge !== undefined) {
                points.push(point(edge));
                const next = links.get(edge);
                links.delete(edge);
                edge = next.find(e => links.has(e));
            }
            if (closed) points.push(points[0]);
            lines.push({ points, closed });
        }

        // Lines ending at the canvas border first; whatever is left is a closed loop
        for (const [edge, next] of links) if (next.length === 1) trace(edge, false);
        for (const edge of links.keys()) trace(edge, true);
        return lines;
    }

    // --- Dots ---
    const dots = []; // per level: dots of the last frame, grouped by grid cell

    // Keep last frame's dots, adding or dropping some where the line stretched or shrank.
    // Laying them out afresh each frame would make whole lines of dots jump.
    function spaceDots(old, length, closed) {
        const first = closed ? (old[0] || 0) : -DOT_SPACING / 2;
        const end = closed ? first + length : length + DOT_SPACING / 2;
        const spaced = [first];
        for (const s of [...old, end]) {
            const prev = spaced[spaced.length - 1], gap = s - prev;
            if (gap < 0.6 * DOT_SPACING) continue;
            const n = Math.round(gap / DOT_SPACING);
            for (let k = 1; k < n; k++) spaced.push(prev + gap * k / n);
            spaced.push(s);
        }
        // The last entry is the end of the line, unless a dot too close to it took its place
        spaced[spaced.length - 1] = end;

        // Nudge each dot towards the middle of its neighbours to even out the gaps
        const result = closed ? [first % length] : [];
        for (let i = 1; i < spaced.length - 1; i++) {
            const s = spaced[i] + 0.05 * (spaced[i - 1] + spaced[i + 1] - 2 * spaced[i]);
            result.push(closed ? s % length : s);
        }
        return result.sort((a, b) => a - b);
    }

    function drawLine({ points, closed }, oldDots, newDots) {
        const segments = [];
        const old = []; // last frame's dots, as distances along this line
        let length = 0;
        for (let i = 1; i < points.length; i++) {
            const [x, y] = points[i - 1];
            const dx = points[i][0] - x, dy = points[i][1] - y;
            const len = Math.hypot(dx, dy);
            if (len === 0) continue;
            const ux = dx / len, uy = dy / len;
            const cell = Math.floor((y + dy / 2) / CELL) * cols + Math.floor((x + dx / 2) / CELL);
            for (const [px, py] of oldDots.get(cell) || []) {
                const along = (px - x) * ux + (py - y) * uy;
                old.push(length + Math.min(Math.max(along, 0), len));
            }
            segments.push({ x, y, ux, uy, cell, start: length, end: length + len });
            length += len;
        }
        if (length === 0) return;
        old.sort((a, b) => a - b);

        let i = 0;
        for (const s of spaceDots(old, length, closed)) {
            while (i < segments.length - 1 && s > segments[i].end) i++;
            const seg = segments[i];
            const x = seg.x + (s - seg.start) * seg.ux;
            const y = seg.y + (s - seg.start) * seg.uy;
            ctx.moveTo(x + DOT_RADIUS, y);
            ctx.arc(x, y, DOT_RADIUS, 0, 2 * Math.PI);
            if (!newDots.has(seg.cell)) newDots.set(seg.cell, []);
            newDots.get(seg.cell).push([x, y]);
        }
    }

    function drawContours(field) {
        ctx.fillStyle = BG_COLOR;
        ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
        ctx.fillStyle = DOT_COLOR;

        for (let lvl = 1; lvl < LEVELS; lvl++) {
            const oldDots = dots[lvl] || new Map();
            dots[lvl] = new Map();
            ctx.beginPath();
            for (const line of traceLines(field, lvl / LEVELS)) drawLine(line, oldDots, dots[lvl]);
            ctx.fill();
        }
    }

    // --- Animation loop ---
    function animate(now) {
        requestAnimationFrame(animate);
        if (now - lastFrame < FRAME_INTERVAL) return;
        lastFrame = now;
        zOff += Z_SPEED * FRAME_INTERVAL;
        drawContours(buildField(zOff));
    }

    // --- Init ---
    resize();
    drawContours(buildField(zOff));
    window.addEventListener('resize', () => {
        resize();
        drawContours(buildField(zOff));
    });
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) requestAnimationFrame(animate);
})();
