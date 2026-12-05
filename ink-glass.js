(() => {
  const canvas = document.querySelector('#ink-glass');
  const backdrop = canvas?.parentElement;
  if (!backdrop) return;

  const vertex = `#version 300 es
    out vec2 uv;
    void main() {
      uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
      gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
    }
  `;

  const header = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    in vec2 uv;
    out vec4 pixel;
  `;

  const grid = `
    uniform vec2 cell;
    vec2 west() { return uv - vec2(cell.x, 0); }
    vec2 east() { return uv + vec2(cell.x, 0); }
    vec2 south() { return uv - vec2(0, cell.y); }
    vec2 north() { return uv + vec2(0, cell.y); }
  `;

  const sampleLinear = `
    vec4 sampleLinear(sampler2D image, vec2 point) {
      vec2 size = vec2(textureSize(image, 0));
      vec2 coord = point * size - .5;
      vec2 t = fract(coord);
      vec2 origin = (floor(coord) + .5) / size;
      vec2 unit = 1.0 / size;
      vec4 lower = mix(texture(image, origin), texture(image, origin + vec2(unit.x, 0)), t.x);
      vec4 upper = mix(texture(image, origin + vec2(0, unit.y)), texture(image, origin + unit), t.x);
      return mix(lower, upper, t.y);
    }
  `;

  const passes = {
    splat: `
      uniform sampler2D source;
      uniform vec2 point;
      uniform vec3 pigment;
      uniform float aspect;
      uniform float size;
      uniform float limit;
      void main() {
        vec2 delta = (uv - point) * vec2(aspect, 1.0);
        float influence = exp(-dot(delta, delta) / (size * size));
        vec3 value = texture(source, uv).xyz + pigment * influence;
        pixel = vec4(clamp(value, -limit, limit), 1.0);
      }
    `,
    shock: sampleLinear + `
      uniform sampler2D source;
      uniform vec2 point;
      uniform vec3 pigment;
      uniform vec3 wave;
      uniform float aspect;
      uniform float injectInk;
      void main() {
        vec2 axes = vec2(aspect, 1.0);
        vec2 delta = (uv - point) * axes;
        float distance = length(delta);
        vec2 outward = delta / max(distance, .0001);
        float angle = atan(outward.y + .0001, outward.x);
        float edge = wave.x * (1.0 + .09 * sin(angle * 7.0 + wave.x * 27.0)
                                    + .047 * cos(angle * 11.0));
        float band = (distance - edge) / (.021 + wave.x * .065);
        float falloff = exp(-band * band);
        float ribs = .54 + .46 * sin(angle * 8.0 + wave.x * 19.0);
        if (injectInk > .5) {
          vec2 back = uv - outward / axes * min(distance, wave.y * falloff);
          vec3 value = sampleLinear(source, back).rgb;
          vec3 tint = mix(pigment, pigment.brg, ribs * .46);
          float dye = wave.z * falloff * (.55 + ribs * .65);
          pixel = vec4(min(value + tint * dye, vec3(4.6)), 1.0);
        } else {
          vec2 force = outward * wave.z * falloff * (17.0 + ribs * 21.0);
          vec2 value = texture(source, uv).xy + force;
          pixel = vec4(clamp(value, -230.0, 230.0), 0, 1);
        }
      }
    `,
    curl: grid + `
      uniform sampler2D flow;
      void main() {
        float spin = texture(flow, east()).y - texture(flow, west()).y
                   - texture(flow, north()).x + texture(flow, south()).x;
        pixel = vec4(spin * .5, 0, 0, 1);
      }
    `,
    swirl: grid + `
      uniform sampler2D flow;
      uniform sampler2D spin;
      uniform float dt;
      void main() {
        float center = texture(spin, uv).x;
        float x = abs(texture(spin, north()).x) - abs(texture(spin, south()).x);
        float y = abs(texture(spin, west()).x) - abs(texture(spin, east()).x);
        vec2 direction = vec2(x, y);
        direction /= max(.001, length(direction));
        vec2 velocity = texture(flow, uv).xy + direction * center * 21.0 * dt;
        pixel = vec4(clamp(velocity, -230.0, 230.0), 0, 1);
      }
    `,
    divergence: grid + `
      uniform sampler2D flow;
      void main() {
        vec2 center = texture(flow, uv).xy;
        float l = west().x < 0.0 ? -center.x : texture(flow, west()).x;
        float r = east().x > 1.0 ? -center.x : texture(flow, east()).x;
        float b = south().y < 0.0 ? -center.y : texture(flow, south()).y;
        float t = north().y > 1.0 ? -center.y : texture(flow, north()).y;
        pixel = vec4(.5 * (r - l + t - b), 0, 0, 1);
      }
    `,
    pressure: grid + `
      uniform sampler2D source;
      uniform sampler2D divergence;
      void main() {
        float sides = texture(source, west()).x + texture(source, east()).x
                    + texture(source, south()).x + texture(source, north()).x;
        float pressure = (sides - texture(divergence, uv).x) * .25;
        pixel = vec4(pressure * .985, 0, 0, 1);
      }
    `,
    project: grid + `
      uniform sampler2D flow;
      uniform sampler2D pressure;
      void main() {
        vec2 gradient = vec2(texture(pressure, east()).x - texture(pressure, west()).x,
                             texture(pressure, north()).x - texture(pressure, south()).x);
        vec2 velocity = texture(flow, uv).xy - gradient;
        vec2 edge = smoothstep(vec2(0), cell * 1.8, min(uv, 1.0 - uv));
        pixel = vec4(velocity * edge, 0, 1);
      }
    `,
    transport: sampleLinear + `
      uniform sampler2D flow;
      uniform sampler2D source;
      uniform vec2 cell;
      uniform float dt;
      uniform float decay;
      void main() {
        vec2 velocity = sampleLinear(flow, uv).xy;
        pixel = sampleLinear(source, uv - velocity * cell * dt) * exp(-dt * decay);
      }
    `,
    glass: sampleLinear + `
      uniform sampler2D flow;
      uniform sampler2D ink;
      uniform vec2 resolution;
      uniform vec2 cell;
      uniform float progress;
      uniform float clock;

      float random(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * .1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }

      float noise(vec2 p) {
        vec2 tile = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(random(tile), random(tile + vec2(1, 0)), f.x),
                   mix(random(tile + vec2(0, 1)), random(tile + vec2(1, 1)), f.x), f.y);
      }

      float folds(vec2 p) {
        float a = .50 * noise(p);
        p = mat2(1.45, 1.32, -1.32, 1.45) * p + 8.0;
        a += .25 * noise(p);
        p = mat2(1.4, 1.45, -1.45, 1.4) * p + 4.5;
        a += .125 * noise(p) + .0625 * noise(p * 2.05 + 2.0);
        return a;
      }

      vec3 spectrum(float hue) {
        vec3 rgb = abs(fract(hue + vec3(0.0, .666667, .333333)) * 6.0 - 3.0);
        return clamp(rgb - 1.0, 0.0, 1.0);
      }

      vec3 protectContrast(vec3 color) {
        color = clamp(color, 0.0, 1.0);
        vec3 linear = mix(color / 12.92, pow((color + .055) / 1.055, vec3(2.4)), step(.04045, color));
        float luminance = dot(linear, vec3(.2126, .7152, .0722));
        // Roll off bright areas in linear light. Scale all channels together to preserve the hue.
        float excess = max(0.0, luminance - .076);
        float mapped = min(luminance, .076) + .078 * excess / (.078 + excess);
        linear *= mapped / max(luminance, .00001);
        return mix(linear * 12.92, 1.055 * pow(linear, vec3(1.0 / 2.4)) - .055, step(.0031308, linear));
      }

      void main() {
        vec2 view = (uv - .5) * resolution / min(resolution.x, resolution.y);
        vec2 movement = sampleLinear(flow, uv).xy * cell;
        vec2 p = view * (2.4 + progress * .38) - movement * .19;
        p += vec2(progress * 1.28, -progress * .65);
        float drift = clock * .075;
        vec2 shift = vec2(folds(p * .96 + vec2(2.9, drift)),
                          folds(p * .91 + vec2(-.58, 6.2 - drift)));
        vec2 warp = p + 3.9 * (shift - .48);
        float layer = folds(warp + vec2(shift.y * 2.0, -shift.x * 1.9));
        float sheet = folds(p * .55 + 4.9 * vec2(layer, shift.x));
        float wave = sin(warp.x * 3.6 + warp.y * 5.0 + sheet * 10.0);
        float vein = pow(max(.0, wave), 11.0) * smoothstep(.36, .75, sheet);
        float smoke = smoothstep(.26, .7, sheet);
        float murk = smoothstep(.27, .72, layer);
        vec3 dye = max(vec3(0), sampleLinear(ink, uv).rgb);
        vec2 offset = 1.5 / vec2(textureSize(ink, 0));
        vec3 left = sampleLinear(ink, uv - vec2(offset.x, 0)).rgb;
        vec3 top = sampleLinear(ink, uv + vec2(0, offset.y)).rgb;
        float glint = min(.27, length((dye - left) + (top - dye) * .5));
        float strength = max(dye.r, max(dye.g, dye.b));
        float saturation = strength - min(dye.r, min(dye.g, dye.b));
        vec3 brightHue = spectrum(.63 + shift.x * .49 + uv.x * .72 + uv.y * .16 + progress * .31);
        vec3 darkHue = spectrum(.27 + shift.y * .56 + uv.y * .61 - uv.x * .26 + progress * .24);
        vec3 backgroundHue = mix(brightHue, darkHue, smoothstep(.22, .67, layer) * .69);
        vec3 pigment = (dye - strength + saturation) / max(saturation, .001);
        pigment = mix(brightHue, pigment, smoothstep(.04, .31, saturation / max(strength, .001)));
        float coverage = 1.0 - exp(-strength * 1.1);

        vec3 black = vec3(.027, .025, .033);
        vec3 base = black + backgroundHue * (smoke * murk * .44) + brightHue * vein * .24;
        vec3 liquid = black + (.09 + pigment * .84) * (.51 + .36 * murk + glint * 1.35);
        vec3 color = mix(base, liquid, coverage * .96);
        color *= 1.0 - .18 * smoothstep(.28, 1.2, length(view * vec2(.62, .8)));
        color += (random(gl_FragCoord.xy) - .5) * .026;
        pixel = vec4(protectContrast(color), 1);
      }
    `
  };

  function createGlass() {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error);
    }

    const quad = compile(gl.VERTEX_SHADER, vertex);
    const programs = {};
    try {
      for (const [name, source] of Object.entries(passes)) {
        const fragment = compile(gl.FRAGMENT_SHADER, header + source);
        const program = gl.createProgram();
        gl.attachShader(program, quad);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        gl.deleteShader(fragment);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const error = gl.getProgramInfoLog(program);
          gl.deleteProgram(program);
          throw new Error(error);
        }
        programs[name] = { program, locations: new Map() };
      }
    } catch (error) {
      for (const { program } of Object.values(programs)) gl.deleteProgram(program);
      throw error;
    } finally {
      gl.deleteShader(quad);
    }

    const targets = [];
    let flow;
    let ink;
    let pressure;
    let spin;
    let divergence;
    let cell;
    let quality;

    function makeTarget(width, height) {
      const texture = gl.createTexture();
      const buffer = gl.createFramebuffer();
      const target = { texture, buffer, width, height };
      targets.push(target);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Fluid render target unavailable.');
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      return target;
    }

    function doubleTarget(width, height) {
      return {
        read: makeTarget(width, height),
        write: makeTarget(width, height),
        swap() { [this.read, this.write] = [this.write, this.read]; }
      };
    }

    function render(name, output, uniforms) {
      const { program, locations } = programs[name];
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, output?.buffer ?? null);
      gl.viewport(0, 0, output?.width ?? canvas.width, output?.height ?? canvas.height);
      let unit = 0;
      for (const [key, value] of Object.entries(uniforms)) {
        if (!locations.has(key)) locations.set(key, gl.getUniformLocation(program, key));
        const location = locations.get(key);
        if (typeof value === 'number') {
          gl.uniform1f(location, value);
        } else if (Array.isArray(value)) {
          if (value.length === 2) gl.uniform2fv(location, value);
          else gl.uniform3fv(location, value);
        } else {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, value.texture);
          gl.uniform1i(location, unit++);
        }
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function mark(field, point, pigment, size) {
      render('splat', field.write, {
        source: field.read, point, pigment, size, aspect: canvas.width / canvas.height,
        limit: field === ink ? 4.6 : 230
      });
      field.swap();
    }

    function reset() {
      for (const { texture, buffer } of targets) {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(buffer);
      }
      targets.length = 0;
    }

    function resize(width, height) {
      const mobile = width < 720;
      const density = Math.min(devicePixelRatio || 1, 1.35, Math.sqrt((mobile ? 350000 : 1100000) / (width * height)));
      const backingWidth = Math.max(1, Math.round(width * density));
      const backingHeight = Math.max(1, Math.round(height * density));
      if (flow && canvas.width === backingWidth && canvas.height === backingHeight) return;
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      reset();

      const dimensions = size => width > height
        ? [Math.round(size * Math.min(2.6, width / height)), size]
        : [size, Math.round(size * Math.min(2.6, height / width))];
      quality = mobile ? 7 : 13;
      const [columns, rows] = dimensions(mobile ? 64 : 100);
      cell = [1 / columns, 1 / rows];
      flow = doubleTarget(columns, rows);
      pressure = doubleTarget(columns, rows);
      spin = makeTarget(columns, rows);
      divergence = makeTarget(columns, rows);
      ink = doubleTarget(...dimensions(mobile ? 165 : 305));

      mark(ink, [.18, .67], [.40, .04, .60], .15);
      mark(flow, [.18, .67], [19, -6, 0], .19);
      mark(ink, [.61, .39], [.02, .42, .38], .14);
      mark(flow, [.61, .39], [-12, 13, 0], .18);
      mark(ink, [.87, .58], [.54, .21, .03], .14);
      mark(flow, [.87, .58], [-13, -8, 0], .17);
    }

    function stroke(point, deltaX, deltaY, pigment, amount) {
      const strength = 42 * amount + 18;
      mark(flow, point, [
        Math.max(-225, Math.min(225, deltaX * flow.read.width * strength)),
        Math.max(-225, Math.min(225, deltaY * flow.read.height * strength)),
        0
      ], .025 + amount * .011);
      mark(ink, point, pigment.map(channel => channel * amount * .53), .018 + amount * .009);
    }

    function burst(point, pigment, progress, dt) {
      const strength = (1 - progress) ** .8 * dt * 60;
      const wave = [.014 + progress * .42, .018 * strength, .51 * strength];
      const aspect = canvas.width / canvas.height;
      render('shock', ink.write, { source: ink.read, point, pigment, wave, aspect, injectInk: 1 });
      ink.swap();
      render('shock', flow.write, { source: flow.read, point, pigment, wave, aspect, injectInk: 0 });
      flow.swap();
    }

    function step(dt, interacting) {
      if (interacting) {
        render('curl', spin, { flow: flow.read, cell });
        render('swirl', flow.write, { flow: flow.read, spin, cell, dt });
        flow.swap();
        render('divergence', divergence, { flow: flow.read, cell });
        for (let i = 0; i < quality; i++) {
          render('pressure', pressure.write, { source: pressure.read, divergence, cell });
          pressure.swap();
        }
        render('project', flow.write, { flow: flow.read, pressure: pressure.read, cell });
        flow.swap();
      }

      function transport(field, decay) {
        render('transport', field.write, { flow: flow.read, source: field.read, cell, dt, decay });
        field.swap();
      }
      transport(flow, 1.2);
      transport(ink, .74);
    }

    function show(progress, clock) {
      render('glass', null, {
        flow: flow.read, ink: ink.read, resolution: [canvas.width, canvas.height], cell, progress, clock
      });
    }

    function dispose() {
      reset();
      for (const { program } of Object.values(programs)) gl.deleteProgram(program);
    }

    return { resize, stroke, burst, step, show, dispose };
  }

  function createCanvasGlass(layer) {
    const context = layer.getContext('2d');
    if (!context) return null;

    let columns = 0;
    let rows = 0;
    let field;
    let next;
    let image;
    let pressure;
    let pressureNext;
    let divergence;
    const currents = [
      { x: .25, y: .61, phase: .4, color: [.35, .25, .82] },
      { x: .72, y: .37, phase: 3.4, color: [.07, .62, .56] }
    ];

    function resize(width, height) {
      const resolution = width < 720 ? 65 : 82;
      const scale = resolution / Math.min(width, height);
      const nextColumns = Math.min(resolution * 3, Math.round(width * scale));
      const nextRows = Math.min(resolution * 3, Math.round(height * scale));
      if (columns === nextColumns && rows === nextRows) return;
      columns = layer.width = nextColumns;
      rows = layer.height = nextRows;
      field = new Float32Array(columns * rows * 5);
      next = new Float32Array(field.length);
      pressure = new Float32Array(columns * rows);
      pressureNext = new Float32Array(pressure.length);
      divergence = new Float32Array(pressure.length);
      image = context.createImageData(columns, rows);
    }

    function applyInk(point, radius, stamp) {
      const centerX = point[0] * (columns - 1);
      const centerY = point[1] * (rows - 1);
      const minX = Math.max(0, Math.floor(centerX - radius));
      const maxX = Math.min(columns - 1, Math.ceil(centerX + radius));
      const minY = Math.max(0, Math.floor(centerY - radius));
      const maxY = Math.min(rows - 1, Math.ceil(centerY + radius));
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          stamp((y * columns + x) * 5, x - centerX, y - centerY);
        }
      }
    }

    function deposit(index, horizontal, vertical, pigment, amount) {
      field[index] = Math.max(-140, Math.min(140, field[index] + horizontal));
      field[index + 1] = Math.max(-140, Math.min(140, field[index + 1] + vertical));
      for (let channel = 0; channel < 3; channel++) {
        field[index + 2 + channel] = Math.min(4.6, field[index + 2 + channel] + pigment[channel] * amount);
      }
    }

    function stroke(point, dx, dy, pigment, amount) {
      const radius = Math.max(2, Math.min(columns, rows) * (.032 + .012 * amount));
      const u = dx * columns * 42;
      const v = dy * rows * 42;
      const swirl = Math.min(5, Math.hypot(u, v) * .09);
      applyInk(point, radius * 2.7, (index, x, y) => {
        const weight = Math.exp(-(x * x + y * y) / (radius * radius));
        deposit(index, (u - y * swirl) * weight, (v + x * swirl) * weight, pigment, weight * .85 * amount);
      });
    }

    function burst(point, pigment, progress, dt) {
      const radius = (.019 + progress * .44) * rows;
      const width = Math.max(1.4, rows * (.018 + progress * .02));
      const strength = (1 - progress) ** .65 * dt * 60;
      applyInk(point, radius * 1.15 + width * 3, (index, x, y) => {
        const distance = Math.hypot(x, y);
        if (!distance) return;
        const angle = Math.atan2(y, x);
        const crest = radius * (1 + .09 * Math.sin(angle * 7 + progress * 5));
        const band = (distance - crest) / width;
        const weight = Math.exp(-band * band) * strength;
        const petals = .52 + .48 * Math.cos(angle * 11 - progress * 3);
        const force = (23 + petals * 22) * weight / distance;
        deposit(index, x * force, y * force, pigment, weight * (.37 + petals * .34));
      });
    }

    function projectVelocity() {
      for (let y = 1; y < rows - 1; y++) {
        for (let x = 1; x < columns - 1; x++) {
          const cell = y * columns + x;
          const left = (cell - 1) * 5;
          const right = (cell + 1) * 5;
          const bottom = (cell - columns) * 5;
          const top = (cell + columns) * 5;
          divergence[cell] = .5 * (field[right] - field[left] + field[top + 1] - field[bottom + 1]);
        }
      }

      for (let pass = 0; pass < 5; pass++) {
        for (let y = 1; y < rows - 1; y++) {
          for (let x = 1; x < columns - 1; x++) {
            const cell = y * columns + x;
            pressureNext[cell] = (pressure[cell - 1] + pressure[cell + 1]
              + pressure[cell - columns] + pressure[cell + columns] - divergence[cell]) * .245;
          }
        }
        [pressure, pressureNext] = [pressureNext, pressure];
      }
      for (let y = 1; y < rows - 1; y++) {
        for (let x = 1; x < columns - 1; x++) {
          const cell = y * columns + x;
          const index = cell * 5;
          field[index] -= pressure[cell + 1] - pressure[cell - 1];
          field[index + 1] -= pressure[cell + columns] - pressure[cell - columns];
        }
      }
    }

    function drift(time, dt) {
      const radius = Math.min(columns, rows) * .093;
      for (const { x, y, phase, color } of currents) {
        const path = time * .55 + phase;
        const center = [x + .17 * Math.sin(path), y + .14 * Math.cos(path * .77)];
        const horizontal = Math.cos(path) * 6;
        const vertical = -Math.sin(path * .77) * 4;
        applyInk(center, radius * 2.3, (index, dx, dy) => {
          const influence = Math.exp(-(dx * dx + dy * dy) / (radius * radius)) * dt;
          deposit(index, (horizontal - dy * .45) * influence,
            (vertical + dx * .45) * influence, color, .63 * influence);
        });
      }
    }

    function step(dt, interacting) {
      if (interacting) projectVelocity();
      const velocityDecay = Math.exp(-dt * 1.6);
      const inkDecay = Math.exp(-dt * 1.0);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const index = (y * columns + x) * 5;
          const sx = Math.max(0, Math.min(columns - 1.001, x - field[index] * dt));
          const sy = Math.max(0, Math.min(rows - 1.001, y - field[index + 1] * dt));
          const left = Math.floor(sx);
          const bottom = Math.floor(sy);
          const tx = sx - left;
          const ty = sy - bottom;
          const a = (bottom * columns + left) * 5;
          const b = a + columns * 5;
          for (let channel = 0; channel < 5; channel++) {
            const lower = field[a + channel] * (1 - tx) + field[a + 5 + channel] * tx;
            const upper = field[b + channel] * (1 - tx) + field[b + 5 + channel] * tx;
            next[index + channel] = (lower * (1 - ty) + upper * ty) * (channel < 2 ? velocityDecay : inkDecay);
          }
          if (x === 0 || x === columns - 1) next[index] = 0;
          if (y === 0 || y === rows - 1) next[index + 1] = 0;
        }
      }
      [field, next] = [next, field];
    }

    function show() {
      const pixels = image.data;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const index = (y * columns + x) * 5;
          const pixel = ((rows - 1 - y) * columns + x) * 4;
          const red = field[index + 2];
          const green = field[index + 3];
          const blue = field[index + 4];
          const highest = Math.max(red, green, blue);
          if (highest < .009) {
            pixels[pixel + 3] = 0;
            continue;
          }

          // Keep accumulated ink saturated and bound its lightness behind the text.
          const floor = Math.min(red, green, blue) * .83;
          const scale = .82 / Math.max(.04, highest - floor);
          const r = (red - floor) * scale + .05;
          const g = (green - floor) * scale + .05;
          const b = (blue - floor) * scale + .05;
          const luma = .2126 * r ** 2.2 + .7152 * g ** 2.2 + .0722 * b ** 2.2;
          const light = Math.min(1, (.133 / luma) ** (1 / 2.2)) * 255;
          pixels[pixel] = r * light;
          pixels[pixel + 1] = g * light;
          pixels[pixel + 2] = b * light;
          pixels[pixel + 3] = Math.min(.94, 1 - Math.exp(-highest * 1.7)) * 255;
        }
      }
      context.putImageData(image, 0, 0);
    }

    return { resize, stroke, burst, drift, step, show };
  }

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const idleSpeed = .4;
  let glass = null;
  let canvasLayer;
  let canvasGlass;
  let frame = 0;
  let idleTimer = 0;
  let clock = 0;
  let lastFrame = 0;
  let activeUntil = 0;
  let speed = idleSpeed;
  let scrollProgress = 0;
  let sceneProgress = 0;
  let pageRange = 1;
  let cssWidth = 0;
  let cssHeight = 0;
  let previous = null;
  let touch = null;
  let hue = .7;
  const queue = [];
  const bursts = [];
  const colors = [
    [.69, .19, 1], [.18, .41, 1], [.02, .84, 1], [.09, .95, .52],
    [.90, .85, .12], [1, .42, .06], [1, .08, .30], [.96, .12, .76]
  ];

  function colorAfter(change) {
    hue = (hue + change) % colors.length;
    const slot = Math.floor(hue);
    const mix = hue - slot;
    const first = colors[slot];
    const next = colors[(slot + 1) % colors.length];
    return first.map((value, channel) => value + (next[channel] - value) * mix);
  }

  function schedule() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
    if (glass && !frame && !document.hidden) frame = requestAnimationFrame(animate);
  }

  function stopFrames() {
    clearTimeout(idleTimer);
    cancelAnimationFrame(frame);
    idleTimer = 0;
    frame = 0;
    lastFrame = 0;
  }

  function animate(now) {
    frame = 0;
    if (!glass || document.hidden) return;
    for (const mark of queue.splice(0)) glass.stroke(...mark);
    if (motion.matches) {
      glass.show(0, 0);
      return;
    }
    const interacting = now < activeUntil;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, interacting ? .05 : .1) : .016;
    lastFrame = now;
    const remaining = scrollProgress - sceneProgress;
    sceneProgress = Math.abs(remaining) > .001 ? sceneProgress + remaining * .13 : scrollProgress;
    for (let i = bursts.length - 1; i >= 0; i--) {
      const burst = bursts[i];
      const progress = (now - burst.start) / 620;
      if (progress >= 1) bursts.splice(i, 1);
      else glass.burst(burst.point, burst.color, Math.max(progress, 0), dt);
    }
    speed = interacting ? 1 : idleSpeed + (speed - idleSpeed) * Math.exp(-dt * 3);
    const simulationTime = dt * speed;
    clock += simulationTime;
    if (!interacting) glass.drift?.(clock, simulationTime);
    glass.step(simulationTime, interacting);
    glass.show(sceneProgress, clock);
    if (interacting || sceneProgress !== scrollProgress) schedule();
    else idleTimer = setTimeout(schedule, cssWidth < 720 ? 48 : 33);
  }

  function updateScroll() {
    const progress = Math.max(0, Math.min(1, window.scrollY / pageRange));
    if (progress === scrollProgress) return;
    scrollProgress = progress;
    if (!motion.matches) schedule();
  }

  function measurePage() {
    pageRange = Math.max(1, document.documentElement.scrollHeight - cssHeight);
    updateScroll();
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    if (width === cssWidth && height === cssHeight) return;
    cssWidth = width;
    cssHeight = height;
    measurePage();
    fitRenderer();
  }

  function fitRenderer() {
    if (!glass || !cssWidth || !cssHeight) return;
    try {
      glass.resize(cssWidth, cssHeight);
      schedule();
    } catch {
      if (glass === canvasGlass) {
        canvasLayer.style.visibility = 'hidden';
        glass = null;
      } else {
        glass.dispose();
        useCanvasFallback();
      }
    }
  }

  function useCanvasFallback() {
    canvas.style.visibility = 'hidden';
    if (!canvasLayer) {
      canvasLayer = document.createElement('canvas');
      backdrop.append(canvasLayer);
      canvasGlass = createCanvasGlass(canvasLayer);
    }
    glass = canvasGlass;
    canvasLayer.style.visibility = glass ? 'visible' : 'hidden';
    fitRenderer();
  }

  function initialize() {
    resize();
    try {
      glass = createGlass();
    } catch (error) {
      console.warn('Ink rendering unavailable:', error.message);
      glass = null;
    }
    if (glass) {
      canvas.style.visibility = 'visible';
      if (canvasLayer) canvasLayer.style.visibility = 'hidden';
      fitRenderer();
    } else {
      useCanvasFallback();
    }
  }

  function position(event) {
    return [
      Math.max(0, Math.min(1, event.clientX / cssWidth)),
      Math.max(0, Math.min(1, 1 - event.clientY / cssHeight))
    ];
  }

  function paint(contact) {
    if (motion.matches || !cssWidth || !cssHeight) return;
    const [x, y] = position(contact);

    if (!glass) {
      backdrop.style.setProperty('--ink-x', `${x * 100}%`);
      backdrop.style.setProperty('--ink-y', `${(1 - y) * 100}%`);
      return;
    }

    const now = performance.now();
    const dx = previous ? x - previous.x : 0;
    const dy = previous ? y - previous.y : 0;
    const distance = Math.hypot(dx * cssWidth, dy * cssHeight);
    if (previous && distance < 1.4) return;

    const speed = distance / Math.max(12, previous ? now - previous.time : 16);
    const heat = Math.max(0, Math.min(1, (speed - .32) / 1.18));
    const amount = .72 + heat * .7;
    const pigment = colorAfter(distance * .0045);
    const points = Math.max(1, Math.min(7, Math.ceil(distance / 22)));
    for (let i = 1; i <= points; i++) {
      const remainder = 1 - i / points;
      queue.push([[x - dx * remainder, y - dy * remainder], dx / points, dy / points, pigment, amount]);
    }
    if (queue.length > 28) queue.splice(0, queue.length - 28);
    previous = { x, y, time: now };
    activeUntil = now + 2850;
    schedule();
  }

  function endStroke() {
    previous = null;
    touch = null;
  }

  function startBurst(event) {
    if (!glass || !cssWidth || !cssHeight) return;
    const now = performance.now();
    const point = position(event);
    const color = colorAfter(1.37);
    queue.push([point, 0, 0, color, 1.6]);
    if (!motion.matches) {
      if (bursts.length >= 5) bursts.shift();
      bursts.push({ point, color, start: now });
      activeUntil = now + 3100;
    }
    schedule();
  }

  function beginTouch(contact, source, id) {
    touch = { x: contact.clientX, y: contact.clientY, start: performance.now(), moved: false, source, id };
    previous = null;
  }

  function moveTouch(contact) {
    if (Math.hypot(contact.clientX - touch.x, contact.clientY - touch.y) > 9) touch.moved = true;
    paint(contact);
  }

  function finishTouch(contact) {
    if (!touch.moved && performance.now() - touch.start < 430
        && Math.hypot(contact.clientX - touch.x, contact.clientY - touch.y) <= 9) {
      startBurst(contact);
    }
    endStroke();
  }

  function findTouch(list) {
    return Array.from(list).find(contact => contact.identifier === touch.id);
  }

  // Touch events can keep reporting finger movement when the browser takes over a vertical scroll.
  window.addEventListener('touchstart', event => {
    if (event.touches.length === 1) {
      const contact = event.touches[0];
      beginTouch(contact, 'touch', contact.identifier);
    } else {
      endStroke();
    }
  }, { passive: true });
  window.addEventListener('touchmove', event => {
    if (touch?.source !== 'touch') return;
    const contact = findTouch(event.touches);
    if (contact) moveTouch(contact);
  }, { passive: true });
  window.addEventListener('touchend', event => {
    if (touch?.source !== 'touch') return;
    const contact = findTouch(event.changedTouches);
    if (contact) finishTouch(contact);
  }, { passive: true });
  window.addEventListener('touchcancel', endStroke, { passive: true });

  window.addEventListener('pointermove', event => {
    if (!event.isPrimary) return;
    if (event.pointerType === 'touch') {
      if (touch?.source === 'pointer' && touch.id === event.pointerId) moveTouch(event);
    } else {
      paint(event);
    }
  }, { passive: true });
  window.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.sourceCapabilities?.firesTouchEvents) return;
    if (event.pointerType === 'touch') {
      if (touch?.source !== 'touch') beginTouch(event, 'pointer', event.pointerId);
    } else {
      startBurst(event);
    }
  }, { passive: true });
  window.addEventListener('pointerup', event => {
    if (event.isPrimary && event.pointerType === 'touch' && touch?.source === 'pointer'
        && touch.id === event.pointerId) {
      finishTouch(event);
    }
  }, { passive: true });
  window.addEventListener('pointercancel', event => {
    if (event.pointerType !== 'touch' || touch?.source === 'pointer') endStroke();
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') endStroke();
  });
  window.addEventListener('blur', endStroke);
  window.addEventListener('resize', resize);
  window.addEventListener('scroll', updateScroll, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopFrames();
      queue.length = 0;
      bursts.length = 0;
      endStroke();
    } else {
      schedule();
    }
  });
  motion.addEventListener('change', () => {
    queue.length = 0;
    bursts.length = 0;
    endStroke();
    backdrop.style.removeProperty('--ink-x');
    backdrop.style.removeProperty('--ink-y');
    activeUntil = 0;
    speed = idleSpeed;
    stopFrames();
    schedule();
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    stopFrames();
    useCanvasFallback();
  });
  canvas.addEventListener('webglcontextrestored', initialize);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(measurePage).observe(document.body);
  }
  initialize();
})();
