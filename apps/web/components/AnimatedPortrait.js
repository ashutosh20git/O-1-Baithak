'use client';

import { useEffect, useRef } from 'react';

// A shader animates areas of the still artwork; the image remains as a fallback.
export default function AnimatedPortrait() {
  const mountRef = useRef(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let destroyed = false;
    let cleanup = () => {};

    import('three').then((THREE) => {
      if (destroyed) return;
      let renderer;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true }); }
      catch { return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      mount.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      camera.position.z = 2;
      const texture = new THREE.TextureLoader().load('/wedding-portrait.webp');
      texture.colorSpace = THREE.SRGBColorSpace;
      const uniforms = { image: { value: texture }, time: { value: 0 }, pointer: { value: new THREE.Vector2(0, 0) } };
      const geometry = new THREE.PlaneGeometry(2, 2, 64, 96);
      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          varying vec2 vUv;
          uniform float time;
          uniform vec2 pointer;
          void main() {
            vUv = uv;
            vec3 p = position;
            float curtain = smoothstep(0.48, 0.94, uv.y);
            float edge = smoothstep(0.10, 0.48, abs(uv.x - 0.5));
            p.x += sin(time * 0.75 + uv.y * 8.0 + uv.x * 4.0) * 0.008 * curtain * edge;
            p.z += sin(uv.y * 6.0 + time * 0.8) * 0.025 * curtain;
            p.z += (uv.x - 0.5) * pointer.x * 0.025;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D image;
          uniform float time;
          uniform vec2 pointer;
          varying vec2 vUv;
          void main() {
            vec2 uv = vUv;
            float curtain = smoothstep(0.52, 0.92, uv.y);
            float side = smoothstep(0.06, 0.45, abs(uv.x - 0.5));
            uv.x += sin(uv.y * 22.0 + time * 1.05 + uv.x * 5.0) * 0.0035 * curtain * side;
            float flame = 1.0 - smoothstep(0.03, 0.22, distance(vec2(uv.x * 1.35, uv.y), vec2(0.675, 0.32)));
            uv.x += sin(time * 7.0 + uv.y * 55.0) * 0.003 * flame;
            uv.y += sin(time * 5.0 + uv.x * 40.0) * 0.002 * flame;
            uv += pointer * 0.0015 * (1.0 - smoothstep(0.0, 0.5, distance(vUv, vec2(0.5))));
            vec4 pixel = texture2D(image, clamp(uv, 0.001, 0.999));
            float warmth = (0.025 + 0.012 * sin(time * 5.0) + 0.006 * sin(time * 11.0)) * flame;
            pixel.rgb += vec3(warmth, warmth * 0.38, 0.0);
            gl_FragColor = pixel;
            #include <colorspace_fragment>
          }
        `
      });
      const plane = new THREE.Mesh(geometry, material);
      scene.add(plane);
      const resize = () => {
        const { width, height } = mount.getBoundingClientRect();
        if (width && height) renderer.setSize(width, height, false);
      };
      const move = (event) => {
        uniforms.pointer.value.set(event.clientX / window.innerWidth * 2 - 1, 1 - event.clientY / window.innerHeight * 2);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount); resize();
      window.addEventListener('pointermove', move, { passive: true });
      const clock = new THREE.Clock();
      let frame;
      const animate = () => {
        uniforms.time.value = clock.getElapsedTime();
        renderer.render(scene, camera);
        frame = requestAnimationFrame(animate);
      };
      texture.onUpdate = () => { if (!destroyed) mount.classList.add('portrait-ready'); };
      animate();
      cleanup = () => {
        cancelAnimationFrame(frame); observer.disconnect();
        window.removeEventListener('pointermove', move);
        texture.dispose(); geometry.dispose(); material.dispose(); renderer.dispose(); renderer.domElement.remove();
        mount.classList.remove('portrait-ready');
      };
    }).catch(() => {});
    return () => { destroyed = true; cleanup(); };
  }, []);

  return <div className="animated-portrait" ref={mountRef} aria-hidden="true" />;
}
