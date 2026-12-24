import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import earthTextureUrl from '../assets/earth-blue-marble.jpg';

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

function StaticFallback() {
  return (
    <div className="scene-fallback" role="img" aria-label="CodeSangam Earth emblem">
      <svg
        width="112"
        height="112"
        viewBox="0 0 112 112"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <circle cx="56" cy="56" r="40" fill="#17181A" stroke="#2A2D32" strokeWidth="2" />
        <ellipse cx="56" cy="56" rx="40" ry="16" stroke="#3A3E45" strokeWidth="1.5" />
        <ellipse cx="56" cy="56" rx="18" ry="40" stroke="#3A3E45" strokeWidth="1.5" />
        <circle cx="44" cy="42" r="3.5" fill="#E9F056" />
        <circle cx="68" cy="48" r="3.5" fill="#E9F056" />
        <circle cx="54" cy="68" r="3.5" fill="#E9F056" />
      </svg>
      <span>Static preview active (WebGL unavailable)</span>
    </div>
  );
}

export default function HeroScene() {
  const containerRef = useRef(null);
  const [webglSupported, setWebglSupported] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event) => setReducedMotion(event.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isWebGLAvailable()) {
      setWebglSupported(false);
      return undefined;
    }

    let renderer;
    let frameId = null;
    let isVisible = true;
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;

    try {
      const width = container.clientWidth || 320;
      const height = container.clientHeight || 280;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b0d10);

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
      camera.position.set(0, 0, 4.6);

      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      // Soft sunlight + ambient fill so the night side is never pitch black
      const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
      scene.add(ambientLight);

      const sunLight = new THREE.DirectionalLight(0xfff6e5, 1.85);
      sunLight.position.set(5, 2.5, 4);
      scene.add(sunLight);

      const earthGroup = new THREE.Group();
      earthGroup.rotation.z = 0.22;
      earthGroup.rotation.x = 0.16;
      earthGroup.rotation.y = -0.8;
      scene.add(earthGroup);

      const renderFrame = () => {
        renderer.render(scene, camera);
      };

      const loader = new THREE.TextureLoader();
      const earthTexture = loader.load(earthTextureUrl, () => {
        renderFrame();
      });
      earthTexture.colorSpace = THREE.SRGBColorSpace;

      const sphereGeo = new THREE.SphereGeometry(1.42, 48, 36);
      const sphereMat = new THREE.MeshStandardMaterial({
        map: earthTexture,
        roughness: 0.78,
        metalness: 0.04
      });
      const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
      earthGroup.add(sphereMesh);

      const startLoop = () => {
        if (frameId !== null || reducedMotion || !isVisible || document.hidden) return;
        const tick = () => {
          if (!isVisible || document.hidden || reducedMotion) {
            frameId = null;
            return;
          }
          if (!isDragging) {
            earthGroup.rotation.y += 0.0025;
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

      const canvas = renderer.domElement;
      const onPointerDown = (e) => {
        isDragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture?.(e.pointerId);
      };
      const onPointerMove = (e) => {
        if (!isDragging) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        earthGroup.rotation.y += dx * 0.007;
        earthGroup.rotation.x = Math.max(-0.8, Math.min(0.8, earthGroup.rotation.x + dy * 0.005));
        if (reducedMotion) renderFrame();
      };
      const onPointerUp = () => {
        isDragging = false;
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);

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
        const nextW = container.clientWidth || 320;
        const nextH = container.clientHeight || 280;
        camera.aspect = nextW / nextH;
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        renderFrame();
      };
      window.addEventListener('resize', handleResize);

      renderFrame();
      if (!reducedMotion) {
        startLoop();
      }

      return () => {
        stopLoop();
        observer.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('resize', handleResize);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        earthTexture.dispose();
        sphereGeo.dispose();
        sphereMat.dispose();
        renderer.dispose();
        if (canvas.parentNode === container) {
          container.removeChild(canvas);
        }
      };
    } catch {
      setWebglSupported(false);
      return undefined;
    }
  }, [reducedMotion]);

  return (
    <aside className="scene-card" aria-label="Interactive 3D Earth preview">
      <div className="scene-viewport scene-interactive" ref={containerRef}>
        {!webglSupported ? <StaticFallback /> : null}
      </div>
      <div className="scene-caption">
        <span>earth.3d</span>
        <span className="scene-status">
          {!webglSupported
            ? 'Static fallback'
            : reducedMotion
              ? 'Motion paused (reduced-motion)'
              : 'Live WebGL • Drag to spin'}
        </span>
      </div>
    </aside>
  );
}
