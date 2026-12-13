'use client';

import { useEffect, useRef } from 'react';

export default function FireScene() {
  const mountRef = useRef(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let disposed = false;
    let disposeScene = () => {};
    import('three').then((THREE) => {
      if (disposed) return;
      let renderer;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: false }); }
      catch { return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      mount.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
      camera.position.set(0, 0.1, 5);
      const count = 180;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const seeds = Array.from({ length: count }, () => ({ phase: Math.random(), x: Math.random() * 2 - 1, z: Math.random() * 2 - 1, speed: 0.5 + Math.random() * 0.8 }));
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const sprite = document.createElement('canvas');
      sprite.width = sprite.height = 64;
      const ctx = sprite.getContext('2d');
      const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(255,255,255,.95)');
      gradient.addColorStop(.2, 'rgba(255,236,172,.75)');
      gradient.addColorStop(.55, 'rgba(255,125,28,.22)');
      gradient.addColorStop(1, 'rgba(255,65,0,0)');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64);
      const texture = new THREE.CanvasTexture(sprite);
      const material = new THREE.PointsMaterial({ size: .18, map: texture, vertexColors: true, transparent: true, opacity: .65, blending: THREE.AdditiveBlending, depthWrite: false });
      const fire = new THREE.Points(geometry, material);
      scene.add(fire);
      const clock = new THREE.Clock();
      const color = new THREE.Color();
      let frame;
      const resize = () => {
        const { width, height } = mount.getBoundingClientRect();
        if (!width || !height) return;
        renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
      };
      const observer = new ResizeObserver(resize); observer.observe(mount); resize();
      const animate = () => {
        const time = clock.getElapsedTime();
        for (let i = 0; i < count; i++) {
          const p = (seeds[i].phase + time * seeds[i].speed * .28) % 1;
          const spread = (1 - p) * .27 + .025;
          positions[i * 3] = seeds[i].x * spread + Math.sin(time * 3 + p * 8 + seeds[i].z) * .045 * p;
          positions[i * 3 + 1] = -.75 + p * 1.45;
          positions[i * 3 + 2] = seeds[i].z * spread;
          color.setHSL(.035 + (1 - p) * .09, 1, .35 + (1 - p) * .32);
          colors[i * 3] = color.r; colors[i * 3 + 1] = color.g; colors[i * 3 + 2] = color.b;
        }
        geometry.attributes.position.needsUpdate = true;
        geometry.attributes.color.needsUpdate = true;
        mount.parentElement?.style.setProperty('--fire-glow', String(.13 + .055 * Math.sin(time * 5) + .025 * Math.sin(time * 11)));
        renderer.render(scene, camera); frame = requestAnimationFrame(animate);
      };
      animate();
      disposeScene = () => { cancelAnimationFrame(frame); observer.disconnect(); geometry.dispose(); material.dispose(); texture.dispose(); renderer.dispose(); renderer.domElement.remove(); };
    }).catch(() => {});
    return () => { disposed = true; disposeScene(); };
  }, []);
  return <div className="fire-scene" ref={mountRef} aria-hidden="true" />;
}
