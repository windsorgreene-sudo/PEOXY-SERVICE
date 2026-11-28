'use strict';
// Interactive 3D globe in raw WebGL: dotted continents, proxy "nodes", arcs with travelling packets.
// Drag to rotate. Pauses when off-screen. Falls back silently if WebGL is unavailable.
(function () {
  const VS = `
  attribute vec3 aPos; attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
  uniform float uYaw, uPitch, uScale, uPx, uSizeMul, uAlphaMul;
  varying float vA; varying vec3 vC;
  void main(){
    vec3 p = aPos;
    float cy = cos(uYaw), sy = sin(uYaw);
    p = vec3(cy*p.x + sy*p.z, p.y, -sy*p.x + cy*p.z);
    float cp = cos(uPitch), sp = sin(uPitch);
    p = vec3(p.x, cp*p.y - sp*p.z, sp*p.y + cp*p.z);
    float persp = 1.0 / (1.0 - p.z * 0.22);
    gl_Position = vec4(p.xy * persp * uScale, -p.z * 0.5, 1.0);
    gl_PointSize = aSize * uPx * persp * uSizeMul;
    float front = smoothstep(-0.2, 0.4, p.z);
    vA = aAlpha * uAlphaMul * (0.10 + 0.90 * front);
    vC = aColor;
  }`;
  const FS = `
  precision mediump float; varying float vA; varying vec3 vC; uniform float uPoint;
  void main(){
    float a = vA;
    if (uPoint > 0.5) { float d = length(gl_PointCoord - vec2(0.5)); if (d > 0.5) discard; a *= smoothstep(0.5, 0.12, d); }
    gl_FragColor = vec4(vC * a, a);
  }`;

  const rad = (d) => (d * Math.PI) / 180;
  const ll = (lat, lon) => { const la = rad(lat), lo = rad(lon); return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]; };

  // Rough continent blobs: [lat, lon, half-height deg, half-width deg]
  const LAND = [
    [48, -100, 22, 36], [22, -100, 9, 13], [64, -150, 8, 14], [72, -40, 9, 17],
    [-14, -60, 26, 15], [-38, -66, 12, 8], [8, -72, 8, 8],
    [52, 14, 11, 26], [64, 15, 8, 14], [8, 20, 26, 24], [-22, 25, 12, 14], [30, 15, 7, 24],
    [52, 92, 20, 55], [32, 100, 14, 30], [22, 78, 11, 9], [12, 105, 10, 10], [28, 45, 10, 14], [36, 138, 6, 5], [-2, 114, 7, 14],
    [-25, 134, 12, 20],
  ];
  const inLand = (lat, lon) => {
    const n = Math.sin(lat * 12.9898 + lon * 78.233) * 43758.5453; const j = (n - Math.floor(n)) * 0.28;
    for (const [la, lo, rh, rw] of LAND) {
      let dl = lon - lo; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
      const v = ((lat - la) / rh) ** 2 + (dl / rw) ** 2;
      if (v < 0.85 + j) return true;
    }
    return false;
  };

  const CITIES = [
    ['Mumbai', 19.07, 72.88], ['Delhi', 28.6, 77.2], ['Bengaluru', 12.97, 77.59], ['Singapore', 1.35, 103.82],
    ['Tokyo', 35.68, 139.69], ['Sydney', -33.87, 151.2], ['London', 51.5, -0.12], ['Frankfurt', 50.11, 8.68],
    ['New York', 40.71, -74.0], ['San Francisco', 37.77, -122.42], ['Sao Paulo', -23.55, -46.63], ['Dubai', 25.2, 55.27],
    ['Johannesburg', -26.2, 28.04], ['Seoul', 37.56, 126.97],
  ];
  const LINKS = [[0, 7], [0, 3], [1, 6], [2, 11], [3, 4], [3, 5], [7, 8], [8, 9], [6, 8], [10, 8], [11, 12], [4, 9], [1, 13], [0, 11], [7, 6]];
  const PAL = [[0.22, 0.85, 1.0], [0.55, 0.48, 1.0], [0.30, 0.94, 0.77], [1.0, 0.71, 0.33], [1.0, 0.42, 0.55], [0.72, 0.94, 0.30]], DIM = [0.42, 0.50, 0.78];

  function mount(container, onReady) {
    let readyFired = false;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    container.prepend(canvas);
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) { canvas.remove(); return () => {}; }

    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.remove(); return () => {}; }
    gl.useProgram(prog);
    const U = {}; ['uYaw', 'uPitch', 'uScale', 'uPx', 'uSizeMul', 'uAlphaMul', 'uPoint'].forEach((n) => (U[n] = gl.getUniformLocation(prog, n)));
    const A = { pos: gl.getAttribLocation(prog, 'aPos'), size: gl.getAttribLocation(prog, 'aSize'), alpha: gl.getAttribLocation(prog, 'aAlpha'), color: gl.getAttribLocation(prog, 'aColor') };
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // vertex = pos(3) size(1) alpha(1) color(3)
    const STRIDE = 8 * 4;
    const mkBuf = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage); return { b, n: data.length / 8 }; };
    const bind = (buf) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.b);
      gl.enableVertexAttribArray(A.pos); gl.vertexAttribPointer(A.pos, 3, gl.FLOAT, false, STRIDE, 0);
      gl.enableVertexAttribArray(A.size); gl.vertexAttribPointer(A.size, 1, gl.FLOAT, false, STRIDE, 12);
      gl.enableVertexAttribArray(A.alpha); gl.vertexAttribPointer(A.alpha, 1, gl.FLOAT, false, STRIDE, 16);
      gl.enableVertexAttribArray(A.color); gl.vertexAttribPointer(A.color, 3, gl.FLOAT, false, STRIDE, 20);
    };

    // dots
    const N = 5200, dots = [];
    const GA = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), t = i * GA;
      const x = Math.sin(t) * r, z = Math.cos(t) * r;
      const lat = (Math.asin(y) * 180) / Math.PI, lon = (Math.atan2(x, z) * 180) / Math.PI;
      const land = inLand(lat, lon);
      dots.push(x, y, z, land ? 2.7 : 1.2, land ? 0.95 : 0.22, ...(land ? [0.80, 0.90, 1.0] : DIM));
    }
    const dotBuf = mkBuf(new Float32Array(dots), gl.STATIC_DRAW);

    // nodes
    const nodePos = CITIES.map((c) => ll(c[1], c[2]));
    const nodeData = [];
    nodePos.forEach((p, i) => nodeData.push(...p, 5.4, 1, ...PAL[i % PAL.length]));
    const nodeBuf = mkBuf(new Float32Array(nodeData), gl.STATIC_DRAW);

    // arcs
    const arcs = [], arcLines = [];
    const SEG = 44;
    LINKS.forEach(([i, j], li) => {
      const C = PAL[li % PAL.length];
      const a = nodePos[i], b = nodePos[j];
      const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
      const om = Math.acos(dot), so = Math.sin(om) || 1, lift = 0.05 + 0.30 * (om / Math.PI);
      const pts = [];
      for (let k = 0; k <= SEG; k++) {
        const t = k / SEG, s1 = Math.sin((1 - t) * om) / so, s2 = Math.sin(t * om) / so, rr = 1 + lift * Math.sin(Math.PI * t);
        pts.push([(a[0] * s1 + b[0] * s2) * rr, (a[1] * s1 + b[1] * s2) * rr, (a[2] * s1 + b[2] * s2) * rr]);
      }
      arcs.push(pts);
      for (let k = 0; k < SEG; k++) { const a1 = 0.15 + 0.45 * Math.sin(Math.PI * k / SEG), a2 = 0.15 + 0.45 * Math.sin(Math.PI * (k + 1) / SEG); arcLines.push(...pts[k], 1, a1, ...C, ...pts[k + 1], 1, a2, ...C); }
    });
    const arcBuf = mkBuf(new Float32Array(arcLines), gl.STATIC_DRAW);

    // packets (dynamic)
    const packets = arcs.map((_, i) => ({ t: (i * 0.37) % 1, v: 0.14 + (i % 5) * 0.025 }));
    const pktArr = new Float32Array(arcs.length * 8);
    const pktBuf = { b: gl.createBuffer(), n: arcs.length };
    gl.bindBuffer(gl.ARRAY_BUFFER, pktBuf.b); gl.bufferData(gl.ARRAY_BUFFER, pktArr, gl.DYNAMIC_DRAW);

    // state
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let yaw = -rad(78), pitch = 0.42, vel = 0, dragging = false, lastX = 0, lastY = 0, raf = 0, visible = true, last = performance.now(), time = 0;
    let w = 0, h = 0, dpr = 1;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = container.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width * dpr)); h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
    }

    function draw() {
      if (w < 2 || h < 2) return;
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(U.uYaw, yaw); gl.uniform1f(U.uPitch, pitch); gl.uniform1f(U.uScale, 0.74);
      gl.uniform1f(U.uPx, (w / 560) * 1.0 * (dpr > 1 ? 1 : 1)); gl.uniform1f(U.uSizeMul, 1); gl.uniform1f(U.uAlphaMul, 1);
      gl.uniform1f(U.uPoint, 1);
      bind(dotBuf); gl.drawArrays(gl.POINTS, 0, dotBuf.n);
      gl.uniform1f(U.uPoint, 0);
      bind(arcBuf); gl.drawArrays(gl.LINES, 0, arcBuf.n);
      gl.uniform1f(U.uPoint, 1);
      // node halos pulse, then cores
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
      bind(nodeBuf);
      gl.uniform1f(U.uSizeMul, 2.6 + pulse * 1.4); gl.uniform1f(U.uAlphaMul, 0.16 - pulse * 0.08); gl.drawArrays(gl.POINTS, 0, nodeBuf.n);
      gl.uniform1f(U.uSizeMul, 1); gl.uniform1f(U.uAlphaMul, 1); gl.drawArrays(gl.POINTS, 0, nodeBuf.n);
      // packets
      packets.forEach((p, i) => {
        const pts = arcs[i], f = p.t * SEG, k = Math.max(0, Math.min(SEG - 1, Math.floor(f))), m = f - k, a = pts[k], b = pts[k + 1];
        pktArr.set([a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m, 4.2, 1, 1, 1, 1], i * 8);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, pktBuf.b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pktArr);
      bind(pktBuf); gl.drawArrays(gl.POINTS, 0, pktBuf.n);
      if (!readyFired && !gl.isContextLost()) { readyFired = true; canvas.classList.add('on'); if (onReady) onReady(); }
    }

    function frame(now) {
      raf = 0;
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now; time += dt;
      if (!dragging) { yaw += vel * dt; vel += (-0.10 - vel) * Math.min(1, dt * 1.6); }
      packets.forEach((p) => { p.t += p.v * dt; if (p.t >= 1) p.t -= 1; });
      draw();
      if (visible && !document.hidden && !reduce) raf = requestAnimationFrame(frame);
    }
    const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };

    const down = (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; vel = 0; canvas.setPointerCapture(e.pointerId); };
    const move = (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
      yaw += dx * 0.0062; pitch = Math.max(-0.2, Math.min(1.0, pitch + dy * 0.004)); vel = dx * 0.0062 * 40;
      if (reduce) draw();
    };
    const up = () => { dragging = false; vel = Math.max(-1.5, Math.min(1.5, vel)); };
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);

    const ro = new ResizeObserver(() => { resize(); draw(); }); ro.observe(container);
    const io = new IntersectionObserver((en) => { visible = en[0].isIntersecting; if (visible) kick(); }); io.observe(container);
    const vis = () => { if (!document.hidden) kick(); };
    document.addEventListener('visibilitychange', vis);

    resize(); draw(); if (!reduce) kick();
    return function destroy() {
      cancelAnimationFrame(raf); raf = 0; visible = false; ro.disconnect(); io.disconnect();
      document.removeEventListener('visibilitychange', vis); canvas.remove();
      const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
    };
  }
  window.Globe = { mount, cities: CITIES.map((c) => c[0]) };
})();
