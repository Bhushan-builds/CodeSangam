import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import sunTexUrl from '../assets/planets/2k_sun.jpg';
import mercuryTexUrl from '../assets/planets/2k_mercury.jpg';
import venusTexUrl from '../assets/planets/2k_venus_surface.jpg';
import marsTexUrl from '../assets/planets/2k_mars.jpg';
import jupiterTexUrl from '../assets/planets/2k_jupiter.jpg';
import saturnTexUrl from '../assets/planets/2k_saturn.jpg';
import saturnRingTexUrl from '../assets/planets/2k_saturn_ring_alpha.png';
import uranusTexUrl from '../assets/planets/2k_uranus.jpg';
import neptuneTexUrl from '../assets/planets/2k_neptune.jpg';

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

function createSunGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 226, 138, 0.92)');
  grad.addColorStop(0.4, 'rgba(253, 184, 19, 0.42)');
  grad.addColorStop(1, 'rgba(253, 184, 19, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOrbitRing(radius) {
  const pts = [];
  for (let i = 0; i < 64; i += 1) {
    const theta = (i / 64) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(theta) * radius, 0, Math.sin(theta) * radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: 0x3b404a,
    transparent: true,
    opacity: 0.45
  });
  return { mesh: new THREE.LineLoop(geo, mat), geo, mat };
}

function createSaturnRingGeometry(innerR, outerR) {
  const geo = new THREE.RingGeometry(innerR, outerR, 64);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v3 = new THREE.Vector3();
  const mid = (innerR + outerR) / 2;
  for (let i = 0; i < pos.count; i += 1) {
    v3.fromBufferAttribute(pos, i);
    uv.setXY(i, v3.length() < mid ? 0 : 1, 1);
  }
  return geo;
}

const MARGIN_BODIES = [
  // Left margin & lower-left corner
  { name: 'sun', nx: -0.84, ny: 0.34, radius: 1.05, orbit: 0, speed: 0, tex: sunTexUrl, isSun: true },
  { name: 'mercury', nx: -0.73, ny: 0.58, radius: 0.21, orbit: 0.38, speed: 0.008, angle: 0.5, tex: mercuryTexUrl },
  { name: 'venus', nx: -0.87, ny: -0.22, radius: 0.34, orbit: 0.48, speed: 0.006, angle: 2.2, tex: venusTexUrl },
  { name: 'mars', nx: -0.72, ny: -0.56, radius: 0.29, orbit: 0.52, speed: 0.005, angle: 4.1, tex: marsTexUrl },
  // Right margin
  { name: 'jupiter', nx: 0.78, ny: 0.50, radius: 0.72, orbit: 0.55, speed: 0.0035, angle: 1.0, tex: jupiterTexUrl },
  { name: 'saturn', nx: 0.87, ny: -0.04, radius: 0.58, orbit: 0.55, speed: 0.003, angle: 3.4, tex: saturnTexUrl, hasRings: true },
  { name: 'uranus', nx: 0.74, ny: -0.56, radius: 0.42, orbit: 0.46, speed: 0.0025, angle: 5.0, tex: uranusTexUrl },
  { name: 'neptune', nx: 0.88, ny: -0.48, radius: 0.40, orbit: 0.44, speed: 0.002, angle: 2.6, tex: neptuneTexUrl }
];

export default function HeroSolarBackground() {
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
      const height = container.clientHeight || 520;
      const camZ = 14;
      const fov = 45;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(fov, width / Math.max(height, 1), 0.1, 100);
      camera.position.set(0, 0, camZ);

      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'low-power'
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(width, height);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      // Very low ambient + one point light at the Sun for true day/night sides
      scene.add(new THREE.AmbientLight(0xffffff, 0.1));
      const sunPointLight = new THREE.PointLight(0xfff1d0, 140, 60, 1.4);
      scene.add(sunPointLight);

      const halfHeight = Math.tan((fov * Math.PI) / 360) * camZ;
      const getHalfWidth = (w, h) => halfHeight * (w / Math.max(h, 1));

      // Stars across full width
      const starCount = window.innerWidth < 720 ? 150 : 420;
      const starPositions = new Float32Array(starCount * 3);
      const initHalfW = getHalfWidth(width, height);
      for (let i = 0; i < starCount; i += 1) {
        starPositions[i * 3] = (Math.random() - 0.5) * initHalfW * 2.2;
        starPositions[i * 3 + 1] = (Math.random() - 0.5) * halfHeight * 2.1;
        starPositions[i * 3 + 2] = -2 - Math.random() * 8;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
      const starMat = new THREE.PointsMaterial({
        color: 0xe6e9ef,
        size: 0.085,
        transparent: true,
        opacity: 0.78
      });
      scene.add(new THREE.Points(starGeo, starMat));
      disposables.push(starGeo, starMat);

      const planetsGroup = new THREE.Group();
      scene.add(planetsGroup);

      const renderFrame = () => {
        renderer.render(scene, camera);
      };

      const loader = new THREE.TextureLoader();
      const glowTex = createSunGlowTexture();
      const saturnRingTex = loader.load(saturnRingTexUrl, renderFrame);
      saturnRingTex.colorSpace = THREE.SRGBColorSpace;
      disposables.push(glowTex, saturnRingTex);

      const bodies = MARGIN_BODIES.map((spec) => {
        const anchor = new THREE.Group();
        anchor.rotation.x = 0.25;
        anchor.rotation.z = spec.nx < 0 ? 0.12 : -0.12;
        planetsGroup.add(anchor);

        const tex = loader.load(spec.tex, renderFrame);
        tex.colorSpace = THREE.SRGBColorSpace;
        disposables.push(tex);

        if (spec.isSun) {
          const sunGeo = new THREE.SphereGeometry(spec.radius, 36, 24);
          const sunMat = new THREE.MeshBasicMaterial({ map: tex });
          const sunMesh = new THREE.Mesh(sunGeo, sunMat);
          anchor.add(sunMesh);
          disposables.push(sunGeo, sunMat);

          const spriteMat = new THREE.SpriteMaterial({
            map: glowTex,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            blending: THREE.AdditiveBlending
          });
          const glow = new THREE.Sprite(spriteMat);
          glow.scale.set(spec.radius * 4.3, spec.radius * 4.3, 1);
          anchor.add(glow);
          disposables.push(spriteMat);

          return { spec, anchor, pivot: null, mesh: sunMesh };
        }

        const ring = createOrbitRing(spec.orbit);
        anchor.add(ring.mesh);
        disposables.push(ring.geo, ring.mat);

        const pivot = new THREE.Group();
        pivot.rotation.y = spec.angle;
        anchor.add(pivot);

        const geo = new THREE.SphereGeometry(spec.radius, 32, 24);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.82,
          metalness: 0.04
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.x = spec.orbit;
        pivot.add(mesh);
        disposables.push(geo, mat);

        if (spec.hasRings) {
          const satRingGeo = createSaturnRingGeometry(spec.radius * 1.32, spec.radius * 2.25);
          const satRingMat = new THREE.MeshStandardMaterial({
            map: saturnRingTex,
            side: THREE.DoubleSide,
            transparent: true,
            alphaTest: 0.02,
            roughness: 0.85
          });
          const satRing = new THREE.Mesh(satRingGeo, satRingMat);
          satRing.rotation.x = Math.PI / 2.35;
          mesh.add(satRing);
          disposables.push(satRingGeo, satRingMat);
        }

        return { spec, anchor, pivot, mesh };
      });

      const layoutBodies = (w, h) => {
        const hw = getHalfWidth(w, h);
        const showSidePlanets = w >= 1260;
        planetsGroup.visible = showSidePlanets;
        for (const b of bodies) {
          const x = b.spec.nx * hw;
          const y = b.spec.ny * halfHeight;
          b.anchor.position.set(x, y, 0);
          if (b.spec.isSun) {
            sunPointLight.position.set(x, y, 2.5);
          }
        }
      };

      layoutBodies(width, height);

      const startLoop = () => {
        if (frameId !== null || reducedMotion || !isVisible || document.hidden) return;
        const tick = () => {
          if (!isVisible || document.hidden || reducedMotion) {
            frameId = null;
            return;
          }
          for (const b of bodies) {
            if (b.pivot) b.pivot.rotation.y += b.spec.speed;
            if (b.mesh) b.mesh.rotation.y += 0.006;
          }
          renderFrame();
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
          if (isVisible && !reducedMotion) startLoop();
          else stopLoop();
        },
        { threshold: 0.05 }
      );
      observer.observe(container);

      const onVisibility = () => {
        if (document.hidden) stopLoop();
        else if (isVisible && !reducedMotion) startLoop();
      };
      document.addEventListener('visibilitychange', onVisibility);

      const handleResize = () => {
        if (!container || !renderer) return;
        const nextW = container.clientWidth || window.innerWidth;
        const nextH = container.clientHeight || 520;
        camera.aspect = nextW / Math.max(nextH, 1);
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        layoutBodies(nextW, nextH);
        renderFrame();
      };
      window.addEventListener('resize', handleResize);

      renderFrame();
      if (!reducedMotion) startLoop();

      return () => {
        stopLoop();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('resize', handleResize);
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

  return (
    <div
      className={`hero-solar-bg ${!webglOk ? 'hero-solar-fallback' : ''}`}
      ref={containerRef}
      aria-hidden="true"
    />
  );
}
