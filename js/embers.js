/* open-os — ember field.
   Hot embers rise off the orange planet toward the light column. They drift on
   a slow thermal wind, cool from white-gold to deep orange as they climb, part
   and swirl around the pointer, and get dragged along by its wake. Moving the
   pointer fast throws off fresh sparks; clicking the background releases a
   burst. Scrolling rushes them upward with depth parallax (near embers move
   more than far ones).

   Zero dependencies. Raw WebGL (one buffer, one draw call, additive
   blending) with a Canvas 2D fallback when WebGL is unavailable. CPU
   simulation (~1k particles) so the pointer can push them with real
   momentum.
   Progressive enhancement: skipped on reduced-motion; any failure (no WebGL,
   lost context) leaves the site untouched. */
(function () {
    'use strict';

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var host = document.querySelector('.page-bg');
    if (!host) return;

    var canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';

    /* Renderer: WebGL when available, Canvas 2D otherwise (hardware
       acceleration off, sandboxed frames, old GPUs). Both draw the same
       simulation. window.__embers reports which one is running. */
    var R = initGL() || init2D();
    if (!R) { window.__embers = 'off'; return; }
    window.__embers = R.kind;

    function initGL() {
        var gl;
        try {
            gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
        } catch (e) { gl = null; }
        if (!gl) return null;

        var VS = [
            'attribute vec2 aPos;',      /* CSS px */
            'attribute vec4 aData;',     /* size(px), alpha, temperature 0..1, cyan mix */
            'uniform vec2 uRes;',
            'uniform float uDpr;',
            'uniform float uMaxSize;',
            'varying float vA;',
            'varying float vT;',
            'varying float vM;',
            'void main() {',
            '    vec2 c = aPos / uRes * 2.0 - 1.0;',
            '    gl_Position = vec4(c.x, -c.y, 0.0, 1.0);',
            '    gl_PointSize = min(aData.x * uDpr, uMaxSize);',
            '    vA = aData.y; vT = aData.z; vM = aData.w;',
            '}'
        ].join('\n');

        var FS = [
            'precision mediump float;',
            'varying float vA;',
            'varying float vT;',
            'varying float vM;',
            'void main() {',
            '    float d = length(gl_PointCoord - 0.5) * 2.0;',
            '    if (d > 1.0) discard;',
            '    float core = exp(-d * d * 16.0);',
            '    float halo = exp(-d * d * 3.2) * 0.5;',
            '    vec3 ember = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.78, 0.40), vT);',  /* cools as it climbs */
            '    vec3 col = mix(ember, vec3(0.55, 0.85, 1.0), vM);',                  /* a few circuit-cyan sparks */
            '    col = mix(col, vec3(1.0, 0.97, 0.88), core * (0.35 + 0.5 * vT));',    /* white-hot heart */
            '    float a = (core + halo) * vA * (1.0 - smoothstep(0.8, 1.0, d));',
            '    gl_FragColor = vec4(col * a, a);',                                   /* premultiplied */
            '}'
        ].join('\n');

        function shader(type, src) {
            var sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
        }
        var vs = shader(gl.VERTEX_SHADER, VS), fs = shader(gl.FRAGMENT_SHADER, FS);
        if (!vs || !fs) return null;
        var prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
        gl.useProgram(prog);

        var aPos = gl.getAttribLocation(prog, 'aPos');
        var aData = gl.getAttribLocation(prog, 'aData');
        var uRes = gl.getUniformLocation(prog, 'uRes');
        var uDpr = gl.getUniformLocation(prog, 'uDpr');
        gl.uniform1f(gl.getUniformLocation(prog, 'uMaxSize'), gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);         /* additive (premultiplied): overlapping embers glow */
        gl.clearColor(0, 0, 0, 0);

        var vbo = gl.createBuffer(), allocated = 0;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(aData);
        gl.vertexAttribPointer(aData, 4, gl.FLOAT, false, 24, 8);

        return {
            kind: 'webgl',
            resize: function (w, h, dpr) {
                gl.viewport(0, 0, canvas.width, canvas.height);
                gl.uniform2f(uRes, w, h);
                gl.uniform1f(uDpr, dpr);
            },
            draw: function (data, count) {
                if (allocated !== data.byteLength) {
                    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
                    allocated = data.byteLength;
                }
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
                gl.drawArrays(gl.POINTS, 0, count);
            }
        };
    }

    function init2D() {
        /* fresh element: a canvas that already tried WebGL can't switch to 2D */
        var fresh = document.createElement('canvas');
        fresh.setAttribute('aria-hidden', 'true');
        fresh.style.cssText = canvas.style.cssText;
        var ctx = fresh.getContext('2d');
        if (!ctx) return null;
        canvas = fresh;
        if (!ctx) return null;
        /* Pre-rendered glow sprites (hot gold, cooled orange, cyan): one
           drawImage per ember with additive compositing. */
        function sprite(r, g, b) {
            var c = document.createElement('canvas'), S = 64;
            c.width = c.height = S;
            var x = c.getContext('2d'), grd = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
            grd.addColorStop(0, 'rgba(255,248,226,1)');
            grd.addColorStop(0.18, 'rgba(' + r + ',' + g + ',' + b + ',0.9)');
            grd.addColorStop(0.45, 'rgba(' + r + ',' + g + ',' + b + ',0.25)');
            grd.addColorStop(1, 'rgba(' + r + ',' + g + ',' + b + ',0)');
            x.fillStyle = grd;
            x.fillRect(0, 0, S, S);
            return c;
        }
        var hot = sprite(255, 199, 102), cool = sprite(255, 110, 28), blue = sprite(140, 216, 255);
        var dprNow = 1;
        return {
            kind: '2d',
            resize: function (w, h, dpr) { dprNow = dpr; },
            draw: function (data, count) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                ctx.setTransform(dprNow, 0, 0, dprNow, 0, 0);
                ctx.globalCompositeOperation = 'lighter';
                for (var j = 0; j < count; j++) {
                    var o = j * 6, a = data[o + 3];
                    if (a <= 0.01) continue;
                    var sz = data[o + 2] * 1.15;
                    ctx.globalAlpha = a > 1 ? 1 : a;
                    ctx.drawImage(data[o + 5] > 0.5 ? blue : (data[o + 4] > 0.5 ? hot : cool),
                                  data[o] - sz / 2, data[o + 1] - sz / 2, sz, sz);
                }
                ctx.globalAlpha = 1;
            }
        };
    }

    /* ----- Particles ----- */
    var small = window.innerWidth < 768;
    var FIELD = small ? 360 : 900;        /* ambient embers */
    var SPARKS = small ? 70 : 160;        /* pool for pointer trail + click bursts */
    var N = FIELD + SPARKS;
    var STRIDE = 6;                       /* x, y, size, alpha, temp, mix */

    var px = new Float32Array(N), py = new Float32Array(N);
    var vx = new Float32Array(N), vy = new Float32Array(N);
    var depth = new Float32Array(N), size = new Float32Array(N);
    var life = new Float32Array(N), maxLife = new Float32Array(N);
    var rise = new Float32Array(N), phase = new Float32Array(N), cyan = new Float32Array(N);
    var bokeh = new Uint8Array(N);
    var buf = new Float32Array(N * STRIDE);

    var W = window.innerWidth, H = window.innerHeight;
    var DPR = Math.min(window.devicePixelRatio || 1, 1.75);

    function rnd(a, b) { return a + Math.random() * (b - a); }

    /* Horizontal spawn: part uniform, part gathered around the light column */
    function spawnX() {
        if (Math.random() < 0.45) {
            var g = (Math.random() + Math.random() + Math.random()) / 3 - 0.5;  /* ~gaussian */
            return W * (0.5 + g * 0.9);
        }
        return Math.random() * W;
    }

    function spawnField(i, anywhere) {
        var z = Math.random();
        depth[i] = z;
        px[i] = spawnX();
        py[i] = anywhere ? Math.random() * H : H + rnd(5, 60);
        vx[i] = 0;
        vy[i] = 0;
        var flare = Math.random() < 0.05;
        size[i] = (4 + Math.pow(Math.random(), 2.5) * 11) * (0.5 + 1.4 * z * z) * (flare ? 1.9 : 1);
        rise[i] = rnd(16, 52) * (0.35 + 0.65 * z);
        maxLife[i] = rnd(7, 16);
        life[i] = anywhere ? Math.random() * maxLife[i] * 0.8 : 0;
        phase[i] = Math.random();
        cyan[i] = Math.random() < 0.12 ? 1 : 0;
        /* a few big, soft, out-of-focus embers drifting right in front of the lens */
        bokeh[i] = Math.random() < 0.025 ? 1 : 0;
        if (bokeh[i]) { depth[i] = 1; size[i] = rnd(26, 54); rise[i] = rnd(40, 75); }
    }

    for (var i = 0; i < FIELD; i++) spawnField(i, true);
    for (var s = FIELD; s < N; s++) { life[s] = 1; maxLife[s] = 0; }  /* sparks start dead */

    var nextSpark = FIELD;
    function emitSpark(x, y, dvx, dvy, hot) {
        var k = nextSpark;
        nextSpark = nextSpark + 1 >= N ? FIELD : nextSpark + 1;
        depth[k] = rnd(0.55, 1);
        px[k] = x + rnd(-6, 6);
        py[k] = y + rnd(-6, 6);
        vx[k] = dvx;
        vy[k] = dvy;
        size[k] = rnd(5, 12) * (hot ? 1.35 : 1);
        rise[k] = rnd(30, 80);
        maxLife[k] = rnd(0.9, 2.2);
        life[k] = 0;
        phase[k] = Math.random();
        cyan[k] = Math.random() < 0.15 ? 1 : 0;
        bokeh[k] = 0;
    }

    /* ----- Pointer: repulsion, swirl, wake, trail ----- */
    var mx = -9999, my = -9999, pvx = 0, pvy = 0, hasPointer = false, lastPT = 0, sparkDebt = 0;

    window.addEventListener('pointermove', function (e) {
        var now = performance.now();
        if (hasPointer) {
            var dt = Math.max((now - lastPT) / 1000, 0.008);
            /* smoothed pointer velocity (px/s) */
            pvx += ((e.clientX - mx) / dt - pvx) * 0.35;
            pvy += ((e.clientY - my) / dt - pvy) * 0.35;
        }
        mx = e.clientX; my = e.clientY; lastPT = now; hasPointer = true;
    }, { passive: true });

    document.documentElement.addEventListener('pointerleave', function () { hasPointer = false; mx = my = -9999; pvx = pvy = 0; });

    /* Click on empty background → a burst of sparks */
    window.addEventListener('pointerdown', function (e) {
        if (e.target.closest && e.target.closest('a, button, input, textarea, select, .panel, .device, [role="button"]')) return;
        var n = small ? 22 : 42;
        for (var b = 0; b < n; b++) {
            var ang = Math.random() * Math.PI * 2, sp = rnd(80, 420);
            emitSpark(e.clientX, e.clientY, Math.cos(ang) * sp, Math.sin(ang) * sp - 120, true);
        }
    }, { passive: true });

    /* ----- Scroll: rush + depth parallax ----- */
    var lastScroll = window.scrollY, rush = 0;

    /* ----- Resize ----- */
    function resize() {
        W = window.innerWidth;
        H = window.innerHeight;
        DPR = Math.min(window.devicePixelRatio || 1, 1.75);
        canvas.width = Math.round(W * DPR);
        canvas.height = Math.round(H * DPR);
        R.resize(W, H, DPR);
    }
    var resizePending = false;
    window.addEventListener('resize', function () {
        if (resizePending) return;
        resizePending = true;
        requestAnimationFrame(function () { resizePending = false; resize(); });
    });

    /* ----- Loop ----- */
    var t = 0, last = performance.now(), raf = null;

    function frame(now) {
        var dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        t += dt;

        /* scroll velocity → rush (0..1), plus the raw delta for parallax */
        var sc = window.scrollY, dScroll = sc - lastScroll;
        lastScroll = sc;
        rush += (Math.min(Math.abs(dScroll) / Math.max(dt, 0.001) / 2200, 1) - rush) * Math.min(dt * 4, 1);

        /* pointer velocity decays when the pointer rests */
        pvx *= Math.pow(0.02, dt);
        pvy *= Math.pow(0.02, dt);
        var pSpeed = Math.sqrt(pvx * pvx + pvy * pvy);

        /* fast pointer → trail of fresh sparks */
        if (hasPointer && pSpeed > 260) {
            sparkDebt += Math.min(pSpeed / 260, 6) * dt * 40;
            while (sparkDebt >= 1) {
                sparkDebt -= 1;
                emitSpark(mx, my, -pvx * rnd(0.05, 0.2) + rnd(-40, 40), -pvy * rnd(0.05, 0.2) - rnd(30, 90), false);
            }
        }

        var RAD = small ? 120 : 170;
        var damp = Math.min(dt * 1.6, 1);

        for (var i = 0; i < N; i++) {
            var spark = i >= FIELD;
            if (spark && life[i] >= maxLife[i]) {
                buf[i * STRIDE + 3] = 0;   /* dead spark: invisible */
                continue;
            }

            var z = depth[i], k = 0.35 + 0.65 * z;

            /* thermal wind: slow layered sines */
            var wind = Math.sin(py[i] * 0.004 + t * 0.6 + phase[i] * 6.28) * 14 * k +
                       Math.sin(t * 0.21 + px[i] * 0.0023) * 9;
            var target = -rise[i] * (1 + rush * 5);

            if (spark) {
                /* sparks keep their throw, then lift and slow */
                vx[i] += (wind * 0.5 - vx[i]) * Math.min(dt * 2.2, 1);
                vy[i] += (target - vy[i]) * Math.min(dt * 1.8, 1);
            } else {
                vx[i] += (wind - vx[i]) * damp;
                vy[i] += (target - vy[i]) * damp;
            }

            /* pointer: push out, swirl around, get dragged by the wake */
            if (hasPointer) {
                var dx = px[i] - mx, dy = py[i] - my;
                var d2 = dx * dx + dy * dy, r = RAD * (0.6 + 0.6 * z);
                if (d2 < r * r) {
                    var d = Math.sqrt(d2) || 1, f = 1 - d / r;
                    f *= f;
                    var push = f * 1500 * dt * k;
                    vx[i] += (dx / d) * push - (dy / d) * push * 0.55;   /* radial + tangential swirl */
                    vy[i] += (dy / d) * push + (dx / d) * push * 0.55;
                    vx[i] += pvx * f * dt * 2.2;
                    vy[i] += pvy * f * dt * 2.2;
                }
            }

            px[i] += vx[i] * dt;
            py[i] += vy[i] * dt - dScroll * 0.35 * k;   /* near embers travel more with the page */
            life[i] += dt;

            var L = life[i] / maxLife[i];
            if (!spark && (L >= 1 || py[i] < -40 || px[i] < -80 || px[i] > W + 80 || py[i] > H + 120)) {
                spawnField(i, false);
                L = 0;
            }

            var fadeIn = spark ? 1 : Math.min(life[i] / 1.4, 1);
            var fadeOut = 1 - Math.max((L - 0.68) / 0.32, 0);
            var flicker = 0.62 + 0.38 * Math.sin(t * (2.6 + phase[i] * 5) + phase[i] * 40);
            var alpha = fadeIn * fadeOut * flicker * (0.55 + 1.0 * k) * (1 + rush * 0.7) * (bokeh[i] ? 0.32 : 1);

            var o = i * STRIDE;
            buf[o] = px[i];
            buf[o + 1] = py[i];
            buf[o + 2] = size[i] * (1 + rush * 0.5) * (spark ? 1.2 - L * 0.6 : 1);
            buf[o + 3] = alpha;
            buf[o + 4] = spark ? 1 - L * 0.7 : 1 - L;    /* temperature: cools as it climbs */
            buf[o + 5] = cyan[i];
        }

        R.draw(buf, N);

        raf = requestAnimationFrame(frame);
    }

    function start() {
        if (raf) return;
        last = performance.now();
        lastScroll = window.scrollY;
        raf = requestAnimationFrame(frame);
    }
    function stop() {
        if (raf) { cancelAnimationFrame(raf); raf = null; }
    }

    resize();
    host.appendChild(canvas);
    start();

    document.addEventListener('visibilitychange', function () {
        if (!canvas.isConnected) return;
        if (document.hidden) stop(); else start();
    });

    /* If the GPU drops the context, stop quietly and remove the layer */
    if (R.kind === 'webgl') canvas.addEventListener('webglcontextlost', function (e) {
        e.preventDefault();
        stop();
        canvas.remove();
    });
})();
