import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Tables are in normalized floor units. Leave a central aisle and scale each
// table's diameter with its chair count so large parties don't overlap.
export function drawVenue(host, layout, select) {
  const { tables, columns } = layout;
  const rows = Math.ceil(tables.length / columns);
  const radius = Math.max(1.1, tables[0].chairs.length * .74 / (2*Math.PI));
  const spacing = 2 * radius + 2.5;
  const width = columns * spacing + (columns > 1 ? 2 : 0);
  const depth = rows * spacing;
  const distance = Math.max(1000, width, depth);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,distance*5);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label','3D venue. Drag to rotate, pinch or scroll to zoom.');
  host.appendChild(canvas);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * .47;
  controls.minZoom = .45;
  controls.maxZoom = Math.max(6, Math.max(width,depth)/spacing * 2);
  scene.add(new THREE.HemisphereLight(0xfff8ef, 0xffe6da, 1.8));
  const sun = new THREE.DirectionalLight(0xfff2df,2.2);
  sun.position.set(-10,18,9);
  scene.add(sun);
  const shapes = {
    disc: new THREE.CylinderGeometry(.5,.5,1,40), box: new THREE.BoxGeometry(),
    ball: new THREE.SphereGeometry(.5,10,8)
  };
  const batches = new Map();
  function piece(shape, color, x,y,z,w,h,d, yaw=0, tilt=0) {
    const id = shape + color;
    if (!batches.has(id)) batches.set(id,{ shape, color, matrices: [] });
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt,yaw,0,'YXZ'));
    m.scale(new THREE.Vector3(w,h,d)).setPosition(x,y,z);
    batches.get(id).matrices.push(m);
  }
  const brass = '#c1904a', wine = '#842339', silk = '#fff0ce', teal = '#146568';
  piece('box','#835643',0,-.18,0,width+.25,.28,depth+.25);
  piece('box','#e6cfa9',0,-.03,0,width,.06,depth);
  const aisle = Math.floor(columns/2);
  if (columns > 1) {
    const x = (aisle-columns/2)*spacing;
    piece('box',brass,x,.01,0,1.96,.01,depth);
    piece('box',wine,x,.022,0,1.8,.01,depth);
  }
  const centers = tables.map((table,i) => {
    const col = i%columns;
    const x = (col-(columns-1)/2)*spacing + (columns === 1 ? 0 : col < aisle ? -1 : 1);
    const z = (Math.floor(i/columns)-(rows-1)/2)*spacing;
    const diameter = radius*2;
    piece('disc','#c6a376',x,.02,z,diameter+1.34,.02,diameter+1.34);
    piece('disc','#ecd7ba',x,.04,z,diameter+1.23,.02,diameter+1.23);
    piece('disc','#b98264',x,.4,z,diameter-.08,.73,diameter-.08);
    piece('disc',brass,x,.76,z,diameter+.05,.13,diameter+.05);
    piece('disc',silk,x,.835,z,diameter,.05,diameter);
    table.chairs.forEach((chair,j) => {
      const a = 2*Math.PI*j/table.chairs.length;
      const dx = Math.sin(a), dz = Math.cos(a);
      const px = x + (radius+.33)*dx, pz = z + (radius+.33)*dz;
      const color = chair.wheelchair ? '#275d9d' : chair.name ? wine : chair.unnamed ? '#bf7846' : '#eee6d7';
      for (const side of [-1,1]) {
        const legX = px + side * .18 * dz, legZ = pz - side * .18 * dx;
        piece('box',brass,legX,.25,legZ,.06,.4,.35,a);
      }
      piece('box',color,px,.49,pz,.51,.16,.5,a);
      piece('box',color,px+.25*dx,.79,pz+.25*dz,.51,.57,.09,a);
      piece('box',brass,px+.25*dx,1.09,pz+.25*dz,.52,.045,.1,a);
      if (chair.name || chair.unnamed) {
        piece('disc',brass,x+(radius-.25)*dx,.88,z+(radius-.25)*dz,.35,.03,.35);
        piece('disc','#ffffff',x+(radius-.25)*dx,.906,z+(radius-.25)*dz,.31,.03,.31);
        piece('box',wine,x+(radius-.25)*dx,.93,z+(radius-.25)*dz,.096,.015,.2,a);
      }
    });
    if (table.heater) {
      const hx = x-radius-.87;
      piece('disc',wine,hx,.63,z,.35,1.22,.35);
      piece('disc','#ff7117',hx,1.42,z,.46,.58,.46);
      piece('disc',wine,hx,1.78,z,.74,.11,.74);
    }
    if (table.fan) {
      const fx = x+radius+.87;
      piece('disc',teal,fx,.07,z,.52,.1,.52);
      piece('disc',teal,fx,.78,z,.095,1.5,.095);
      piece('disc',teal,fx,1.6,z,.86,.13,.86,0,Math.PI/2);
      for (let a = 0; a < 6; a++) {
        piece('ball',silk,fx + Math.cos(a*Math.PI/3)*.24,1.6 + Math.sin(a*Math.PI/3)*.24,z+.072,.15,.15,.08);
      }
      piece('ball',silk,fx,1.6,z+.1,.23,.23,.23);
    }
    return new THREE.Vector3(x,1,z);
  });

  for (const {shape,color,matrices} of batches.values()) {
    const batch = new THREE.InstancedMesh(shapes[shape],new THREE.MeshStandardMaterial({color}),matrices.length);
    matrices.forEach((matrix,i) => batch.setMatrixAt(i,matrix));
    scene.add(batch);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius+.85,.076,8,52),new THREE.MeshBasicMaterial({color:teal}));
  ring.rotation.x = Math.PI/2;
  scene.add(ring);
  const labels = document.createElement('canvas');
  labels.className = 'venue-labels';
  host.appendChild(labels);
  const ctx = labels.getContext('2d');
  let selected = 0, start, frame, W, H;
  function render() {
    renderer.render(scene,camera);
    ctx.clearRect(0,0,W,H);
    const scale = H * camera.zoom / (camera.top-camera.bottom);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const badge = Math.max(7,Math.min(12, scale * radius * .72));
    ctx.font = 'bold ' + Math.min(12, Math.round(badge * 1.2)) + 'px system-ui';
    centers.forEach((center,i) => {
      if (i !== selected && scale*spacing < 25) return;
      const pos = center.clone().project(camera);
      const x = (pos.x+1)*W/2, y = (1-pos.y)*H/2;
      ctx.beginPath();
      ctx.arc(x,y,i===selected ? badge + 1 : badge,0,2*Math.PI);
      ctx.fillStyle = i === selected ? teal : '#571524';
      ctx.fill();
      ctx.fillStyle = '#fff9e6';
      ctx.fillText(i+1,x,y);
    });
  }
  function invalidate() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  }
  function mark(i) {
    selected = i;
    ring.position.copy(centers[i]);
    ring.position.y = .12;
    invalidate();
  }
  function resize() {
    W = Math.max(1,host.clientWidth);
    H = Math.max(1,host.clientHeight);
    const ratio = renderer.getPixelRatio();
    labels.width = W*ratio;
    labels.height = H*ratio;
    ctx.scale(ratio,ratio);
    renderer.setSize(W,H);
    const extent = Math.max(depth+2, width*H/W)*.55;
    camera.left = -extent*W/H;
    camera.right = -camera.left;
    camera.top = extent;
    camera.bottom = -extent;
    camera.updateProjectionMatrix();
    invalidate();
  }
  function reset(top=false) {
    controls.target.set(0,0,0);
    camera.position.set(0,distance,top ? .1 : distance*.87);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
    invalidate();
  }
  function focus(i) {
    const target = centers[i].clone();
    camera.position.add(target.clone().sub(controls.target));
    controls.target.copy(target);
    camera.zoom = Math.min(controls.maxZoom, Math.max(1,Math.min(camera.top,camera.right)*1.35/spacing));
    camera.updateProjectionMatrix();
    controls.update();
    mark(i);
  }
  canvas.onpointerdown = e => { start = [e.clientX,e.clientY]; };
  canvas.onpointerup = e => {
    if (!start || Math.hypot(e.clientX-start[0],e.clientY-start[1])>5) return;
    const box = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera({x:2*(e.clientX-box.left)/W-1,y:1-2*(e.clientY-box.top)/H},camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-1),new THREE.Vector3());
    const index = hit && centers.findIndex(c => c.distanceTo(hit) <= radius+1);
    if (index != null && index>=0) select(index);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  controls.addEventListener('change',invalidate);
  resize();
  reset();
  mark(0);
  return { reset, mark, focus, dispose() {
    observer.disconnect();
    controls.dispose();
    cancelAnimationFrame(frame);
    scene.traverse(obj => { if (obj.isMesh) { obj.dispose?.(); obj.material.dispose(); } });
    Object.values(shapes).forEach(g => g.dispose());
    ring.geometry.dispose();
    renderer.dispose();
    canvas.remove();
    labels.remove();
  }};
}
