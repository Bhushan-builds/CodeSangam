import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import saturnTexUrl from '../assets/planets/2k_saturn.jpg';
import saturnRingUrl from '../assets/planets/2k_saturn_ring_alpha.png';
import mercuryTexUrl from '../assets/planets/2k_mercury.jpg';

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

const STAR_VERTEX = `
  attribute float aSize;
  attribute float aPhase;
  uniform float uPixelRatio;
  uniform float uTime;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (18.0 / max(-mvPos.z, 1.0));
    gl_Position = projectionMatrix * mvPos;
    vAlpha = 0.42 + 0.32 * sin(uTime * 1.4 + aPhase);
  }
`;

const STAR_FRAGMENT = `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.08, d);
    gl_FragColor = vec4(uColor, soft * vAlpha);
  }
`;

function makeDisplacedAsteroidGeo(seed) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      1 +
      0.18 * Math.sin(x * 3.1 + seed) +
      0.14 * Math.cos(y * 2.7 - seed * 1.3) +
      0.12 * Math.sin(z * 3.6 + seed * 0.7);
    pos.setXYZ(i, x * n, y * n, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

function makeRadialRingGeo(innerR, outerR, segments = 64) {
  const geo = new THREE.RingGeometry(innerR, outerR, segments);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    const u = (r - innerR) / (outerR - innerR);
    uv.setXY(i, u, 0.5);
  }
  return geo;
}

export default function LandingDepthBg() {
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
      const initW = container.clientWidth || window.innerWidth;
      const initH = container.clientHeight || window.innerHeight;
      const isSmall = initW < 768;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      const camZ = 14;
      const fov = 48;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(fov, initW / Math.max(initH, 1), 0.1, 100);
      camera.position.set(0, 0, camZ);

      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSmall,
        powerPreference: 'low-power'
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(initW, initH);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const halfH = Math.tan((fov * Math.PI) / 360) * camZ;
      const getHalfW = (w, h) => halfH * (w / Math.max(h, 1));

      // One-sided lighting with soft shadow fill and subtle lime rim
      scene.add(new THREE.AmbientLight(0x1f2329, 0.7));
      const keyLight = new THREE.DirectionalLight(0xfff1cc, 1.9);
      keyLight.position.set(10, 6, 9);
      scene.add(keyLight);
      const rimLight = new THREE.DirectionalLight(0xe9f056, 0.45);
      rimLight.position.set(-12, -3, -8);
      scene.add(rimLight);

      const loader = new THREE.TextureLoader();
      const saturnTex = loader.load(saturnTexUrl);
      saturnTex.colorSpace = THREE.SRGBColorSpace;
      const saturnRingTex = loader.load(saturnRingUrl);
      saturnRingTex.colorSpace = THREE.SRGBColorSpace;
      const rockTex = loader.load(mercuryTexUrl);
      rockTex.colorSpace = THREE.SRGBColorSpace;
      disposables.push(saturnTex, saturnRingTex, rockTex);

      // Round soft twinkling star layers
      const starUniforms = [];
      const makeStars = (count, spreadX, spreadY, zMin, zMax, baseSize, colorHex) => {
        const pos = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        const phases = new Float32Array(count);
        for (let i = 0; i < count; i += 1) {
          pos[i * 3] = (Math.random() - 0.5) * spreadX;
          pos[i * 3 + 1] = (Math.random() - 0.5) * spreadY;
          pos[i * 3 + 2] = zMin - Math.random() * (zMax - zMin);
          sizes[i] = baseSize * (0.65 + Math.random() * 1.15);
          phases[i] = Math.random() * Math.PI * 2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
        const mat = new THREE.ShaderMaterial({
          vertexShader: STAR_VERTEX,
          fragmentShader: STAR_FRAGMENT,
          uniforms: {
            uPixelRatio: { value: pixelRatio },
            uTime: { value: 0 },
            uColor: { value: new THREE.Color(colorHex) }
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        starUniforms.push(mat.uniforms);
        disposables.push(geo, mat);
        return new THREE.Points(geo, mat);
      };

      const farStars = makeStars(isSmall ? 140 : 280, 38, 28, -2, -16, 1.45, 0xf4f5f7);
      const nearStars = makeStars(isSmall ? 60 : 120, 30, 24, 1, -4, 2.0, 0xffe4b5);
      scene.add(farStars, nearStars);

      // Irregular rocky asteroids with Mercury rock texture
      const asteroidGroup = new THREE.Group();
      scene.add(asteroidGroup);
      const asteroidMat = new THREE.MeshStandardMaterial({
        map: rockTex,
        color: 0xa8adb5,
        roughness: 0.94,
        metalness: 0.06
      });
      disposables.push(asteroidMat);

      const asteroidCount = isSmall ? 3 : 6;
      const asteroids = [];
      for (let i = 0; i < asteroidCount; i += 1) {
        const geo = makeDisplacedAsteroidGeo(i * 2.1 + 0.5);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, asteroidMat);
        const side = i % 2 === 0 ? -1 : 1;
        const scale = 0.22 + Math.random() * 0.22;
        mesh.scale.set(scale * 1.15, scale * 0.9, scale);
        mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        const yBase = -4.5 + (i / Math.max(asteroidCount - 1, 1)) * 9;
        asteroidGroup.add(mesh);
        asteroids.push({
          mesh,
          side,
          yBase,
          rx: (Math.random() - 0.5) * 0.004,
          ry: (Math.random() - 0.5) * 0.005
        });
      }

      // Small textured Saturn (~1/3 previous size: radius 0.72) in right margin
      const saturnGroup = new THREE.Group();
      saturnGroup.rotation.set(0.32, -0.22, -0.28);
      const saturnGeo = new THREE.SphereGeometry(0.72, 32, 32);
      const saturnMat = new THREE.MeshStandardMaterial({
        map: saturnTex,
        roughness: 0.85,
        metalness: 0.04
      });
      const saturnMesh = new THREE.Mesh(saturnGeo, saturnMat);
      saturnGroup.add(saturnMesh);

      const ringGeo = makeRadialRingGeo(0.95, 1.55, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        map: saturnRingTex,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = Math.PI / 2;
      saturnGroup.add(ringMesh);
      scene.add(saturnGroup);
      disposables.push(saturnGeo, saturnMat, ringGeo, ringMat);

      // Small textured moon in left margin
      const moonGeo = new THREE.SphereGeometry(0.52, 28, 28);
      const moonMat = new THREE.MeshStandardMaterial({
        map: rockTex,
        color: 0xc9cdd4,
        roughness: 0.92,
        metalness: 0.04
      });
      const moonMesh = new THREE.Mesh(moonGeo, moonMat);
      scene.add(moonMesh);
      disposables.push(moonGeo, moonMat);

      // Occasional comet streak
      const cometGeo = new THREE.BufferGeometry();
      const cometPos = new Float32Array([-1.6, 0.35, 0, 0, 0, 0]);
      cometGeo.setAttribute('position', new THREE.BufferAttribute(cometPos, 3));
      const cometMat = new THREE.LineBasicMaterial({
        color: 0xe9f056,
        transparent: true,
        opacity: 0
      });
      const comet = new THREE.Line(cometGeo, cometMat);
      scene.add(comet);
      disposables.push(cometGeo, cometMat);

      const layoutSideObjects = (w, h) => {
        const hw = getHalfW(w, h);
        const showLarge = w >= 1220;
        saturnGroup.visible = showLarge;
        moonMesh.visible = showLarge;

        if (showLarge) {
          saturnGroup.position.set(hw - 1.9, -3.4, -0.5);
          moonMesh.position.set(-hw + 1.65, 1.4, -1.2);
        }

        const marginOffset = Math.max(hw - 1.15, 3.2);
        for (let i = 0; i < asteroids.length; i += 1) {
          const a = asteroids[i];
          a.mesh.position.set(
            a.side * (marginOffset - (i % 2) * 0.45),
            a.yBase,
            -2 - (i % 3) * 0.9
          );
          a.mesh.visible = w >= 900;
        }
      };
      layoutSideObjects(initW, initH);

      let cometTimer = 200;
      let cometActive = false;
      let cometX = -14;
      let cometY = 5;
      let scrollProgress = 0;

      const updateScroll = () => {
        const rect = container.getBoundingClientRect();
        const total = Math.max(container.offsetHeight, window.innerHeight);
        scrollProgress = Math.max(0, Math.min(1, -rect.top / total));
      };
      window.addEventListener('scroll', updateScroll, { passive: true });
      updateScroll();

      const startTime = performance.now();
      const startLoop = () => {
        if (frameId !== null || !isVisible || document.hidden) return;
        const tick = (now) => {
          if (!isVisible || document.hidden) {
            frameId = null;
            return;
          }
          const t = (now - startTime) * 0.001;
          for (const u of starUniforms) u.uTime.value = t;

          farStars.position.y = scrollProgress * 1.3;
          nearStars.position.y = scrollProgress * 2.8;
          asteroidGroup.position.y = scrollProgress * 1.8;

          saturnMesh.rotation.y += 0.0012;
          moonMesh.rotation.y += 0.0008;

          for (const a of asteroids) {
            a.mesh.rotation.x += a.rx;
            a.mesh.rotation.y += a.ry;
          }

          if (!cometActive) {
            cometTimer -= 1;
            if (cometTimer <= 0) {
              cometActive = true;
              cometX = -15;
              cometY = 1 + Math.random() * 5;
              comet.position.set(cometX, cometY, -4);
              cometMat.opacity = 0.65;
            }
          } else {
            cometX += 0.28;
            cometY -= 0.06;
            comet.position.set(cometX, cometY, -4);
            if (cometX > 16) {
              cometActive = false;
              cometMat.opacity = 0;
              cometTimer = 320 + Math.floor(Math.random() * 240);
            }
          }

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
        { threshold: 0.02 }
      );
      observer.observe(container);

      const onVisibility = () => {
        if (document.hidden) stopLoop();
        else if (isVisible) startLoop();
      };
      document.addEventListener('visibilitychange', onVisibility);

      const onResize = () => {
        if (!container || !renderer) return;
        const nextW = container.clientWidth || window.innerWidth;
        const nextH = container.clientHeight || window.innerHeight;
        camera.aspect = nextW / Math.max(nextH, 1);
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        layoutSideObjects(nextW, nextH);
      };
      window.addEventListener('resize', onResize);

      startLoop();

      return () => {
        stopLoop();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('scroll', updateScroll);
        window.removeEventListener('resize', onResize);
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
    return <div className="landing-depth-still" aria-hidden="true" />;
  }

  return <div ref={containerRef} className="landing-depth-bg" aria-hidden="true" />;
}
