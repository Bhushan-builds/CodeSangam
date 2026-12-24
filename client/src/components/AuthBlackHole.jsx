import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

function StaticBlackHoleBg() {
  return <div className="blackhole-bg-still" aria-hidden="true" />;
}

function createNebulaTexture(rgbaInner, rgbaMid) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, rgbaInner);
  grad.addColorStop(0.45, rgbaMid);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const DISC_VERTEX = `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const DISC_FRAGMENT = `
  uniform float uTime;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float r = length(vLocalPos.xy);
    float innerR = 1.08;
    float outerR = 4.6;
    float t = clamp((r - innerR) / (outerR - innerR), 0.0, 1.0);

    float angle = atan(vLocalPos.y, vLocalPos.x);
    float spin = angle + uTime * (1.5 / pow(max(r, 1.05), 1.15)) - r * 1.25;

    float streak1 = fbm(vec2(r * 4.2 - uTime * 0.35, spin * 2.2));
    float streak2 = fbm(vec2(r * 7.5 - uTime * 0.6, spin * 4.0 + 3.1));
    float bands = 0.55 + 0.45 * sin(r * 14.0 - uTime * 1.6 + streak1 * 3.0);
    float intensity = mix(streak1, streak2, 0.45) * bands;

    float doppler = 0.62 + 0.58 * clamp(-vLocalPos.x / max(r, 0.01), -1.0, 1.0);

    vec3 hotWhite = vec3(1.0, 0.97, 0.88);
    vec3 amber = vec3(1.0, 0.702, 0.278);   // #FFB347
    vec3 lime = vec3(0.914, 0.941, 0.337);  // #E9F056

    vec3 col = mix(hotWhite, amber, smoothstep(0.02, 0.45, t));
    col = mix(col, lime, smoothstep(0.42, 0.88, t) * 0.36);

    float innerMask = smoothstep(0.0, 0.05, t);
    float outerMask = 1.0 - smoothstep(0.38, 1.0, t);
    // Softly fade out on the right side behind the login card
    float rightFade = 1.0 - smoothstep(1.2, 6.2, vWorldPos.x) * 0.78;
    float alpha = innerMask * outerMask * rightFade * (0.42 + 0.85 * intensity) * doppler;

    gl_FragColor = vec4(col * (1.2 * doppler), clamp(alpha, 0.0, 0.96));
  }
`;

const LENSED_HALO_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LENSED_HALO_FRAGMENT = `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    float r = length(vUv) * 2.6;
    float angle = atan(vUv.y, vUv.x);

    float rim = exp(-pow((r - 1.01) / 0.038, 2.0)) * 1.15;
    float upperArc = exp(-pow((r - 1.18) / 0.14, 2.0)) * smoothstep(0.0, 0.65, vUv.y);
    float lowerArc = exp(-pow((r - 1.15) / 0.12, 2.0)) * smoothstep(0.0, 0.65, -vUv.y);
    float bloom = exp(-pow((r - 1.08) / 0.38, 2.0)) * 0.32;

    float swirl = 0.85 + 0.15 * sin(angle * 6.0 - uTime * 1.8);
    float doppler = 0.72 + 0.38 * clamp(-vUv.x, -1.0, 1.0);

    vec3 hotWhite = vec3(1.0, 0.96, 0.86);
    vec3 amber = vec3(1.0, 0.702, 0.278);
    vec3 lime = vec3(0.914, 0.941, 0.337);

    vec3 col = mix(hotWhite, amber, smoothstep(0.98, 1.32, r));
    col = mix(col, lime, 0.14 * smoothstep(1.15, 1.55, r));

    float total = (rim + (upperArc * 0.78 + lowerArc * 0.68) * swirl + bloom) * doppler;
    float edgeFade = 1.0 - smoothstep(1.85, 2.55, r);
    float horizonMask = smoothstep(0.95, 0.99, r);

    gl_FragColor = vec4(col, clamp(total * edgeFade * horizonMask, 0.0, 0.95));
  }
`;

const PARTICLE_VERTEX = `
  attribute float aRadius;
  attribute float aAngle;
  attribute float aSpeed;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float minR = 1.1;
    float maxR = 4.2;
    float cycle = fract(aPhase + uTime * (0.04 + 0.05 / max(aRadius, 1.0)));
    float r = maxR - cycle * (maxR - minR);
    float angle = aAngle + uTime * aSpeed * (2.4 / pow(r, 1.25));

    vec3 pos = vec3(cos(angle) * r, position.y * (0.4 + 0.6 * (r / maxR)), sin(angle) * r);
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * wp;
    gl_PointSize = aSize * uPixelRatio * (18.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;

    float doppler = 0.65 + 0.45 * clamp(-pos.x / max(r, 0.01), -1.0, 1.0);
    float rightFade = 1.0 - smoothstep(1.5, 6.2, wp.x) * 0.75;
    float fade = smoothstep(minR, minR + 0.25, r) * (1.0 - smoothstep(maxR - 0.65, maxR, r));
    vAlpha = clamp(fade * doppler * rightFade, 0.0, 0.85);
    vColor = aColor;
  }
`;

const PARTICLE_FRAGMENT = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    gl_FragColor = vec4(vColor, smoothstep(0.5, 0.05, d) * vAlpha);
  }
`;

export default function AuthBlackHole() {
  const containerRef = useRef(null);
  const [webglOk, setWebglOk] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion) return undefined;
    const container = containerRef.current;
    if (!container || !isWebGLAvailable()) {
      setWebglOk(false);
      return undefined;
    }

    let renderer;
    let frameId = null;
    let isVisible = true;
    const disposables = [];

    try {
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      const camZ = 10.5;
      const fov = 45;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(fov, width / Math.max(height, 1), 0.1, 100);
      camera.position.set(0, 1.25, camZ);
      camera.lookAt(0, 0, 0);

      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'low-power'
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const halfH = Math.tan((fov * Math.PI) / 360) * camZ;
      const getHalfW = (w, h) => halfH * (w / Math.max(h, 1));
      const initHalfW = getHalfW(width, height);

      // Stars across the whole page
      const starCount = 380;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i += 1) {
        starPos[i * 3] = (Math.random() - 0.5) * initHalfW * 2.8;
        starPos[i * 3 + 1] = (Math.random() - 0.5) * halfH * 2.6;
        starPos[i * 3 + 2] = -5 - Math.random() * 10;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({
        color: 0xf4f5f7,
        size: 0.055,
        transparent: true,
        opacity: 0.5
      });
      scene.add(new THREE.Points(starGeo, starMat));
      disposables.push(starGeo, starMat);

      // Faint amber & lime dust clouds
      const amberDustTex = createNebulaTexture('rgba(255, 179, 71, 0.12)', 'rgba(255, 179, 71, 0.04)');
      const limeDustTex = createNebulaTexture('rgba(233, 240, 86, 0.1)', 'rgba(233, 240, 86, 0.03)');
      disposables.push(amberDustTex, limeDustTex);

      const dustSpecs = [
        { tex: amberDustTex, x: -3.2, y: 1.5, z: -4, scale: 8.5 },
        { tex: limeDustTex, x: 2.8, y: -1.4, z: -4.5, scale: 7.5 },
        { tex: amberDustTex, x: -0.6, y: -2.2, z: -5, scale: 6.5 }
      ];
      for (const ds of dustSpecs) {
        const sm = new THREE.SpriteMaterial({
          map: ds.tex,
          transparent: true,
          opacity: 0.7,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const sp = new THREE.Sprite(sm);
        sp.position.set(ds.x, ds.y, ds.z);
        sp.scale.set(ds.scale, ds.scale * 0.7, 1);
        scene.add(sp);
        disposables.push(sm);
      }

      // Occasional shooting star
      const shootGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-1.3, 0.45, 0)
      ]);
      const shootMat = new THREE.LineBasicMaterial({
        color: 0xfff4d6,
        transparent: true,
        opacity: 0
      });
      const shootStar = new THREE.Line(shootGeo, shootMat);
      shootStar.position.z = -3;
      scene.add(shootStar);
      disposables.push(shootGeo, shootMat);

      let shootTimer = 2.5;
      let shootActive = false;
      let shootProgress = 0;
      let shootStart = new THREE.Vector2(-4, 3);

      // Black hole ~2x bigger, centred in the left 60%
      const bhGroup = new THREE.Group();
      bhGroup.scale.setScalar(1.9);
      bhGroup.rotation.set(0.14, 0, -0.16);
      scene.add(bhGroup);

      const positionBlackHole = (w, h) => {
        const hw = getHalfW(w, h);
        // Center of left 60% is 30% from left edge -> -0.40 * hw
        bhGroup.position.set(-0.34 * hw, -0.15, 0);
      };
      positionBlackHole(width, height);

      // Pure black event horizon
      const coreGeo = new THREE.SphereGeometry(0.98, 48, 36);
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
      bhGroup.add(new THREE.Mesh(coreGeo, coreMat));
      disposables.push(coreGeo, coreMat);

      // Continuous glowing disc stretching across screen
      const discUniforms = { uTime: { value: 0 } };
      const discGeo = new THREE.RingGeometry(1.08, 4.6, 128, 8);
      const discMat = new THREE.ShaderMaterial({
        vertexShader: DISC_VERTEX,
        fragmentShader: DISC_FRAGMENT,
        uniforms: discUniforms,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const discMesh = new THREE.Mesh(discGeo, discMat);
      discMesh.rotation.x = -Math.PI / 2 + 0.08;
      bhGroup.add(discMesh);
      disposables.push(discGeo, discMat);

      // Lensed halo
      const haloUniforms = { uTime: { value: 0 } };
      const haloGeo = new THREE.PlaneGeometry(5.2, 5.2);
      const haloMat = new THREE.ShaderMaterial({
        vertexShader: LENSED_HALO_VERTEX,
        fragmentShader: LENSED_HALO_FRAGMENT,
        uniforms: haloUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      bhGroup.add(haloMesh);
      disposables.push(haloGeo, haloMat);

      // Accent particles spiraling inward
      const count = 520;
      const positions = new Float32Array(count * 3);
      const radii = new Float32Array(count);
      const angles = new Float32Array(count);
      const speeds = new Float32Array(count);
      const sizes = new Float32Array(count);
      const phases = new Float32Array(count);
      const colors = new Float32Array(count * 3);
      const palette = [
        new THREE.Color(0xffb347),
        new THREE.Color(0xe9f056),
        new THREE.Color(0xfff4d6)
      ];

      for (let i = 0; i < count; i += 1) {
        radii[i] = 1.15 + Math.random() * 2.9;
        angles[i] = Math.random() * Math.PI * 2;
        speeds[i] = 0.65 + Math.random() * 0.5;
        sizes[i] = 0.9 + Math.random() * 1.4;
        phases[i] = Math.random();
        positions[i * 3 + 1] = (Math.random() - 0.5) * 0.1;
        const pick = Math.random();
        const c = pick < 0.5 ? palette[0] : pick < 0.78 ? palette[2] : palette[1];
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      pGeo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
      pGeo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
      pGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
      pGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      pGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      pGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

      const pUniforms = {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio }
      };
      const pMat = new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERTEX,
        fragmentShader: PARTICLE_FRAGMENT,
        uniforms: pUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      bhGroup.add(new THREE.Points(pGeo, pMat));
      disposables.push(pGeo, pMat);

      let targetCamX = 0;
      let targetCamY = 1.25;

      const onMouseMove = (e) => {
        const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
        const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
        targetCamX = nx * 0.5;
        targetCamY = 1.25 - ny * 0.4;
      };
      window.addEventListener('mousemove', onMouseMove);

      let lastTs = performance.now();
      const startLoop = () => {
        if (frameId !== null || !isVisible || document.hidden) return;
        lastTs = performance.now();
        const tick = (now) => {
          if (!isVisible || document.hidden) {
            frameId = null;
            return;
          }
          const dt = Math.min((now - lastTs) / 1000, 0.05);
          lastTs = now;
          discUniforms.uTime.value += dt;
          haloUniforms.uTime.value += dt;
          pUniforms.uTime.value += dt;

          // Shooting star update
          if (!shootActive) {
            shootTimer -= dt;
            if (shootTimer <= 0) {
              shootActive = true;
              shootProgress = 0;
              shootStart.set((Math.random() - 0.3) * 8, 2.2 + Math.random() * 2.2);
              shootTimer = 5 + Math.random() * 6;
            }
          } else {
            shootProgress += dt * 1.65;
            if (shootProgress >= 1) {
              shootActive = false;
              shootMat.opacity = 0;
            } else {
              shootStar.position.x = shootStart.x + shootProgress * 7.5;
              shootStar.position.y = shootStart.y - shootProgress * 2.6;
              shootMat.opacity = Math.sin(shootProgress * Math.PI) * 0.75;
            }
          }

          camera.position.x += (targetCamX - camera.position.x) * 0.06;
          camera.position.y += (targetCamY - camera.position.y) * 0.06;
          camera.lookAt(0, 0, 0);
          haloMesh.lookAt(camera.position);

          renderer.render(scene, camera);
          frameId = window.requestAnimationFrame(tick);
        };
        frameId = window.requestAnimationFrame(tick);
      };

      const stopLoop = () => {
        if (frameId !== null) {
          window.cancelAnimationFrame(frameId);
          frameId = null;
        }
      };

      const observer = new IntersectionObserver(
        ([entry]) => {
          isVisible = entry.isIntersecting;
          if (isVisible) startLoop();
          else stopLoop();
        },
        { threshold: 0.05 }
      );
      observer.observe(container);

      const onVisibility = () => {
        if (document.hidden) stopLoop();
        else if (isVisible) startLoop();
      };
      document.addEventListener('visibilitychange', onVisibility);

      const handleResize = () => {
        if (!container || !renderer) return;
        const nextW = container.clientWidth || window.innerWidth;
        const nextH = container.clientHeight || window.innerHeight;
        camera.aspect = nextW / Math.max(nextH, 1);
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        positionBlackHole(nextW, nextH);
      };
      window.addEventListener('resize', handleResize);

      startLoop();

      return () => {
        stopLoop();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('resize', handleResize);
        window.removeEventListener('mousemove', onMouseMove);
        for (const d of disposables) d.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    } catch {
      setWebglOk(false);
      return undefined;
    }
  }, [reducedMotion]);

  if (reducedMotion || !webglOk) {
    return <StaticBlackHoleBg />;
  }

  return (
    <div
      ref={containerRef}
      className="auth-bh-bg"
      aria-hidden="true"
    />
  );
}
