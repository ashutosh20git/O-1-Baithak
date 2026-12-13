'use client';

import { useEffect, useRef } from 'react';
import { createSparks } from './FireScene';

// Stage coordinates are measured in viewport heights, from the top centre.
// Keep the couple at their original proportions while extending the silk on wide screens.
const backdrop = `
uniform sampler2D portrait;
uniform float aspect, time;
uniform vec2 pointer;
varying vec2 vUv;

vec3 photo(vec2 p) {
  return texture2D(portrait,vec2(clamp(p.x,.021,.979),1.-clamp(p.y,.002,.997))).rgb;
}

void main() {
  float y = 1.-vUv.y;
  float x = (vUv.x-.5)*aspect;
  float a = abs(x);
  float edge = abs(vUv.x-.5)*2.;
  float scale = min(1.03,aspect/.542);
  float u = .5 + x/(.5625*scale);
  float v = .30 + (y-.328)/scale;
  float sway = sin(time*.72 + 4.*y)*.003 + pointer.x*.005;
  float heat = .68 + .18*sin(6.*time) + .14*sin(13.1*time);
  vec2 flame = vec2((u-.481)*.56,v-.67);
  float nearFire = 1.-smoothstep(.0,.10,length(flame));
  float air = sin(58.*v-8.*time) + .55*sin(84.*v-13.*time);
  vec2 sampleAt = vec2(u,v) + vec2(air*.013,(sin(55.*u+time*8.)+air)*.009)*nearFire;
  vec3 couple = photo(sampleAt);
  couple += vec3(.39,.098,.008)*heat*exp(-length(flame)*12.);
  // Surrounding velvet and reflected light on the floor.
  float floorLine = .328+.407*scale;
  float floorLight = smoothstep(floorLine-.06,floorLine+.06,y);
  vec3 color = mix(vec3(.072,.0009,.002),vec3(.24,.001,.004),floorLight);
  color *= (.55 + .6*exp(-a*3.))*(1.-.68*edge*edge);
  float blend = (1.-smoothstep(.401,.479,abs(u-.5)))*smoothstep(.296,.319,v)*(1.-smoothstep(.86,.94,v));
  // Feather away the miniature border and curtains around the figures.
  float silhouette = .255+.104*smoothstep(.335,.43,v)+.120*smoothstep(.46,.63,v);
  blend *= 1.-smoothstep(silhouette-.047,silhouette+.018,abs(u-.5));
  color = mix(color,couple,blend);
  // The original canopy, with a narrow undistorted centre for the pendant.
  float centre = min(.066,aspect*.16);
  float canopy = min(a,centre)/.5625 + max(0.,a-centre)*(.47-centre/.5625)/(.5*aspect-centre);
  vec2 silk = vec2(.5+sign(x)*canopy+sway*smoothstep(.02,.20,y),y*1.08+.012);
  silk.y += .0025*sin(24.*canopy+time)*smoothstep(.08,.3,canopy);
  color = mix(color,photo(silk),1.-smoothstep(.182,.211,y));
  // Swept side drapes. Alternating folds follow a curved, gathered hem.
  float spread = smoothstep(.57,1.38,aspect);
  float opening = .26 + (.22+.31*spread)*sin(2.5*min(y,.63));
  float atHem = edge-opening + sway*2.;
  float fold = atHem*46. + 2.*sin(atHem*13.+y)+.17*sin(time+y*5.);
  float velvet = pow(.5+.5*cos(fold),2.)*(.58+.42*cos(fold*.37));
  vec3 drape = vec3(.029,.0003,.001)+vec3(.32,.002,.007)*velvet;
  float trim = abs(atHem-.021);
  drape += vec3(.84,.32,.048)*(.48+.4*sin(y*450.))*(1.-smoothstep(.003,.007,trim));
  drape += vec3(.55,.155,.014)*(1.-smoothstep(.001,.003,abs(trim-.014)));
  color = mix(color,drape,spread*smoothstep(.115,.193,y)*smoothstep(0.,.01,atHem));
  // Hanging lamps sampled from the supplied chandelier.
  float lampX = abs(x + sway*y*3.)-aspect*.234;
  vec2 lamp = vec2(lampX/.395, (y-.33)/.70);
  float mask = (1.-smoothstep(.038,.046,abs(lamp.x))) * (1.-smoothstep(.055,.069,abs(lamp.y)));
  mask *= 1.-smoothstep(.011,.018,abs(lamp.x)) * (1.-smoothstep(-.037,-.019,lamp.y));
  vec3 brass = photo(lamp+vec2(.5,.157));
  float chain = (1.-smoothstep(.0007,.0017,abs(lampX)))*step(.127,y)*step(y,.299);
  color += spread*(vec3(.77,.35,.04)*chain*(.68+.31*cos(y*550.))+brass*mask*smoothstep(.014,.09,brass.g));
  color += spread*vec3(.27,.072,.006)*exp(-length(vec2(lampX,y-.342))*27.)*heat;
  color += vec3(.20,.045,.004)*exp(-length(vec2(x,y-.328-.37*scale))*9.)*heat;
  vec2 cursor = vec2(pointer.x*aspect, -pointer.y)*.5;
  color += vec3(.061,.014,.002)*exp(-length(vec2(x,y-.5)-cursor)*10.)*length(pointer);
  color *= 1.-.68*smoothstep(.8,1.04,y);
  gl_FragColor = vec4(color,1.);
  #include <colorspace_fragment>
}`;

export default function AnimatedPortrait({ alt }) {
  const ref = useRef(null);
  useEffect(() => {
    const host = ref.current;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let release;
    import('three').then(async THREE => {
      if (disposed) return;
      const portrait = await new THREE.TextureLoader().loadAsync('/wedding-portrait.webp');
      if (disposed) { portrait.dispose(); return; }
      portrait.colorSpace = THREE.SRGBColorSpace;
      let renderer;
      try { renderer = new THREE.WebGLRenderer({ alpha: false }); }
      catch { portrait.dispose(); return; }
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1,1,1,-1,.01,10);
      camera.position.z = 3;
      const pointer = new THREE.Vector2();
      const target = new THREE.Vector2();
      const uniforms = { portrait: { value: portrait }, aspect: { value: 1 }, time: { value: 0 }, pointer: { value: pointer } };
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(2,2), new THREE.ShaderMaterial({
        uniforms, vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: backdrop
      }));
      scene.add(plane);
      const sparks = createSparks(THREE, scene);
      const move = event => target.set(event.clientX / host.clientWidth * 2 - 1, 1 - event.clientY / host.clientHeight * 2);
      let frame;
      const draw = now => {
        cancelAnimationFrame(frame);
        const time = motion.matches ? 0 : now/1000;
        pointer.lerp(target, motion.matches ? 0 : .065);
        uniforms.time.value = time;
        sparks.update(time,uniforms.aspect.value,pointer);
        renderer.render(scene,camera);
        if (!motion.matches && !document.hidden) frame = requestAnimationFrame(draw);
      };
      const resize = () => {
        const {clientWidth:w,clientHeight:h} = host;
        if (!w || !h) return;
        uniforms.aspect.value = w/h;
        renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
        renderer.setSize(w,h,false);
        draw(performance.now());
      };
      const observer = new ResizeObserver(resize);
      resize();
      host.appendChild(renderer.domElement);
      observer.observe(host);
      window.addEventListener('pointermove',move);
      motion.addEventListener('change',resize);
      document.addEventListener('visibilitychange',resize);
      release = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        window.removeEventListener('pointermove',move);
        motion.removeEventListener('change',resize);
        document.removeEventListener('visibilitychange',resize);
        sparks.dispose();
        portrait.dispose();
        plane.geometry.dispose();
        plane.material.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch(() => { /* Keep the static portrait when WebGL cannot load. */ });
    return () => { disposed = true; release?.(); };
  }, []);
  return <div className="wedding-scene" role="img" aria-label={alt} ref={ref}/>;
}
