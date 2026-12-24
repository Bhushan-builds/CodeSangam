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

function createCoreGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 246, 214, 0.95)');
  grad.addColorStop(0.28, 'rgba(255, 179, 71, 0.55)');
  grad.addColorStop(0.65, 'rgba(233, 240, 86, 0.14)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const GALAXY_VERTEX = `
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mvPos = viewMatrix * wp;
    gl_PointSize = aSize * uPixelRatio * (22.0 / max(-mvPos.z, 1.0));
    gl_Position = projectionMatrix * mvPos;

    // Slightly brighter behind translucent panels
    vAlpha = 0.6;
    vColor = aColor;
  }
`;

const GALAXY_FRAGMENT = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    gl_FragColor = vec4(vColor, smoothstep(0.5, 0.05, d) * vAlpha);
  }
`;

export default function DashboardGalaxyBg() {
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
      const camZ = 11;
      const fov = 45;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(fov, width / Math.max(height, 1), 0.1, 100);
      camera.position.set(0, 1.2, camZ);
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

      // Faint stars across the page
      const starCount = 260;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i += 1) {
        starPos[i * 3] = (Math.random() - 0.5) * initHalfW * 2.6;
        starPos[i * 3 + 1] = (Math.random() - 0.5) * halfH * 2.4;
        starPos[i * 3 + 2] = -5 - Math.random() * 8;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({
        color: 0xf4f5f7,
        size: 0.05,
        transparent: true,
        opacity: 0.42
      });
      scene.add(new THREE.Points(starGeo, starMat));
      disposables.push(starGeo, starMat);

      // Spiral galaxy centred behind the whole page
      const galaxyGroup = new THREE.Group();
      galaxyGroup.rotation.set(0.62, 0.08, -0.22);
      scene.add(galaxyGroup);

      const positionGalaxy = () => {
        galaxyGroup.position.set(0, -0.3, -1.8);
      };
      positionGalaxy();

      // Glowing core (dimmer)
      const coreTex = createCoreGlowTexture();
      const coreMat = new THREE.SpriteMaterial({
        map: coreTex,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const coreSprite = new THREE.Sprite(coreMat);
      coreSprite.scale.set(4.6, 4.6, 1);
      galaxyGroup.add(coreSprite);
      disposables.push(coreTex, coreMat);

      // Spiral arms (1400 particles)
      const count = 1400;
      const branches = 4;
      const maxRadius = 8.5;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const sizes = new Float32Array(count);

      const coreCol = new THREE.Color(0xfff4d6);
      const amberCol = new THREE.Color(0xffb347);
      const limeCol = new THREE.Color(0xe9f056);

      for (let i = 0; i < count; i += 1) {
        const r = Math.pow(Math.random(), 1.35) * maxRadius;
        const branchAngle = ((i % branches) / branches) * Math.PI * 2;
        const spinAngle = r * 0.85;
        const scatter = (Math.random() - 0.5) * (0.28 + r * 0.12);
        const yDepth = (Math.random() - 0.5) * (0.55 / (1 + r * 0.35));

        const angle = branchAngle + spinAngle + scatter;
        positions[i * 3] = Math.cos(angle) * r;
        positions[i * 3 + 1] = yDepth;
        positions[i * 3 + 2] = Math.sin(angle) * r;

        sizes[i] = 0.85 + Math.random() * 1.45;

        const t = r / maxRadius;
        const c = new THREE.Color().copy(coreCol);
        c.lerp(i % 3 === 0 ? limeCol : amberCol, Math.min(1, t * 1.35));
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const galGeo = new THREE.BufferGeometry();
      galGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      galGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      galGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

      const galMat = new THREE.ShaderMaterial({
        vertexShader: GALAXY_VERTEX,
        fragmentShader: GALAXY_FRAGMENT,
        uniforms: { uPixelRatio: { value: pixelRatio } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });

      const galPoints = new THREE.Points(galGeo, galMat);
      galaxyGroup.add(galPoints);
      disposables.push(galGeo, galMat);

      let targetCamX = 0;
      let targetCamY = 1.2;

      const onMouseMove = (e) => {
        const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
        const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
        targetCamX = nx * 0.38;
        targetCamY = 1.2 - ny * 0.28;
      };
      window.addEventListener('mousemove', onMouseMove);

      const startLoop = () => {
        if (frameId !== null || !isVisible || document.hidden) return;
        const tick = () => {
          if (!isVisible || document.hidden) {
            frameId = null;
            return;
          }
          galPoints.rotation.y += 0.0008;
          camera.position.x += (targetCamX - camera.position.x) * 0.05;
          camera.position.y += (targetCamY - camera.position.y) * 0.05;
          camera.lookAt(0, 0, 0);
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
        positionGalaxy(nextW, nextH);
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
    return <div className="dash-galaxy-still" aria-hidden="true" />;
  }

  return <div ref={containerRef} className="dash-galaxy-bg" aria-hidden="true" />;
}
