// Embers share the portrait renderer, so they stay aligned with the hearth on resize.
export function createSparks(THREE, scene) {
  const count = 240;
  const seeds = Array.from({ length: count }, () => [Math.random(),Math.random(),Math.random()]);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(count*3),3);
  const colors = new THREE.BufferAttribute(new Float32Array(count*3),3);
  geometry.setAttribute('position',positions);
  geometry.setAttribute('color',colors);
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d');
  const glow = ctx.createRadialGradient(32,32,0,32,32,32);
  glow.addColorStop(0,'white');
  glow.addColorStop(.19,'#ffdd9bce');
  glow.addColorStop(1,'#ff882200');
  ctx.fillStyle = glow;
  ctx.fillRect(0,0,64,64);
  const texture = new THREE.CanvasTexture(sprite);
  const material = new THREE.PointsMaterial({ map:texture, transparent:true, vertexColors:true,
    blending:THREE.AdditiveBlending, depthWrite:false, sizeAttenuation:false });
  const sparks = new THREE.Points(geometry,material);
  sparks.frustumCulled = false;
  scene.add(sparks);
  return {
    update(time,aspect,pointer) {
      const scale = Math.min(1.03,aspect/.542);
      material.size = Math.max(5,window.innerHeight*.012);
      seeds.forEach(([x,z,start],i) => {
        const ember = i<85;
        const phase = (start + time*(ember ? .42 : .029)*(.5+z))%1;
        const drift = Math.sin(time*(ember ? 4 : .65)+8*phase+x*11);
        const horizontal = ember ? ((x-.5)*.068-.01+drift*.013*phase)*scale/aspect
          : x-.5+drift*.012+pointer.x*z*.02;
        const vertical = ember ? .328+(.414-phase*.19)*scale : 1-phase+pointer.y*z*.02;
        positions.setXYZ(i,2*horizontal,1-2*vertical,z+.1);
        const light = ember ? (1-phase)**2*.84 : Math.sin(phase*Math.PI)*(.3+.27*drift)*z;
        colors.setXYZ(i,light,light*.54,light*.16);
      });
      positions.needsUpdate = colors.needsUpdate = true;
    },
    dispose() { geometry.dispose(); texture.dispose(); material.dispose(); }
  };
}
