import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { venueModel, isZone } from './venue-model.mjs';

// A metre maps to one scene unit. Older chats only contain a grid and capacity.
export function drawVenue(host, layout, select) {
  const room = layout.venue && venueModel({...layout,guests:[]});
  const tables = room ? room.tables : layout.tables, columns = layout.columns;
  const rows = Math.ceil(tables.length / columns);
  const radius = Math.max(1.1, tables[0].chairs.length * .74 / (2*Math.PI));
  const spacing = 2 * radius + 2.5;
  const width = room ? room.width : columns * spacing + (columns > 1 ? 2 : 0);
  const depth = room ? room.height : rows * spacing;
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
  controls.maxZoom = Math.max(6,Math.max(width,depth)*2/(room?2:spacing));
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
  if (!room && columns > 1) {
    const x = (aisle-columns/2)*spacing;
    piece('box',brass,x,.01,0,1.96,.01,depth);
    piece('box',wine,x,.022,0,1.8,.01,depth);
  }
  const amenities=[];
  for(const a of room?.amenities||[]){
    if(a.hidden)continue;
    const x=a.x-width/2,z=a.y-depth/2,yaw=-a.rotation*Math.PI/180;
    const height = isZone(a)?.01:({entrance:.03,dance_floor:.05,band:.38,heater:1.1,fan:1.1})[a.type]||.8;
    const color=({warm_zone:'#f4b86f',draughty_zone:'#96c9dd',dance_floor:'#e9b976',band:'#54373b',
      entrance:wine,heater:'#ef7725',fan:teal})[a.type]||'#9b6960';
    piece('box',color,x,height/2+.002,z,a.w,height,a.h,yaw);
    if(height>.1)piece('box',brass,x,height+.02,z,a.w,.04,a.h,yaw);
    amenities.push({name:a.name,position:new THREE.Vector3(x,height+.1,z)});
  }
  const centers = tables.map((table,i) => {
    const col = i%columns;
    const x = room?table.x-width/2:(col-(columns-1)/2)*spacing + (columns === 1 ? 0 : col < aisle ? -1 : 1);
    const z = room?table.y-depth/2:(Math.floor(i/columns)-(rows-1)/2)*spacing;
    const yaw = room?-table.rotation*Math.PI/180:0;
    const round = !room||table.shape==='round', row = room&&table.shape==='row';
    const shape = round?'disc':'box', w=room?table.w:radius*2, h=room?table.h:radius*2;
    if(!row){
      const rug=room?1:1.34;
      piece(shape,'#c6a376',x,.02,z,w+rug,.02,h+rug,yaw);
      piece(shape,'#ecd7ba',x,.04,z,w+rug-.11,.02,h+rug-.11,yaw);
      piece(shape,'#b98264',x,.4,z,w-.08,.73,h-.08,yaw);
      piece(shape,brass,x,.76,z,w+.05,.13,h+.05,yaw);
      piece(shape,silk,x,.835,z,w,.05,h,yaw);
    }
    table.chairs.forEach((chair,j) => {
      // Seat backs point away from the nearest edge. Ceremony rows all face the front.
      let a = 2*Math.PI*j/table.chairs.length;
      if(room){
        const {localX:u,localY:v}=chair;
        const edge = Math.abs(u)*h>Math.abs(v)*w ? Math.sign(u)*Math.PI/2 : v<0?Math.PI:0;
        a=yaw+(row?0:round?Math.atan2(u,v):edge);
      }
      const dx = Math.sin(a), dz = Math.cos(a);
      const px = room?chair.x-width/2:x+(radius+.33)*dx, pz = room?chair.y-depth/2:z+(radius+.33)*dz;
      const color = chair.wheelchair ? '#275d9d' : chair.name ? wine : chair.unnamed ? '#bf7846' : '#eee6d7';
      for (const side of [-1,1]) {
        const legX = px + side * .18 * dz, legZ = pz - side * .18 * dx;
        piece('box',brass,legX,.25,legZ,.06,.4,.35,a);
      }
      const size=room?.44:.51, back=room?.21:.25;
      piece('box',color,px,.49,pz,size,.16,size-.01,a);
      piece('box',color,px+back*dx,.79,pz+back*dz,size,.57,.09,a);
      piece('box',brass,px+back*dx,1.09,pz+back*dz,size+.01,.045,.1,a);
      if (!row&&(chair.name || chair.unnamed)&&chair.localXMetres==null&&chair.localYMetres==null) {
        const placeX=px-(room?.5:.58)*dx, placeZ=pz-(room?.5:.58)*dz;
        piece('disc',brass,placeX,.88,placeZ,.35,.03,.35);
        piece('disc','#ffffff',placeX,.906,placeZ,.31,.03,.31);
        piece('box',wine,placeX,.93,placeZ,.096,.015,.2,a);
      }
    });
    if (!room && table.heater) {
      const hx = x-radius-.87;
      piece('disc',wine,hx,.63,z,.35,1.22,.35);
      piece('disc','#ff7117',hx,1.42,z,.46,.58,.46);
      piece('disc',wine,hx,1.78,z,.74,.11,.74);
    }
    if (!room && table.fan) {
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
  const ring = new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:teal}));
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
    const badge = Math.max(7,Math.min(12, scale * (room?1:radius) * .72));
    ctx.font = 'bold ' + Math.min(12, Math.round(badge * 1.2)) + 'px system-ui';
    if(scale>12)for(const {name,position} of amenities){
      const pos=position.clone().project(camera),x=(pos.x+1)*W/2,y=(1-pos.y)*H/2;
      const text=name.length>22?name.slice(0,21)+'…':name;
      const w=ctx.measureText(text).width+10;
      ctx.fillStyle='#412921de';
      ctx.fillRect(x-w/2,y-9,w,18);
      ctx.fillStyle='#fff9e6';
      ctx.fillText(text,x,y);
    }
    centers.forEach((center,i) => {
      if (i !== selected && scale*(room?2:spacing) < 25) return;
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
    const t=tables[i];
    ring.geometry.dispose();
    if(!room||t.shape==='round'){
      ring.geometry=new THREE.TorusGeometry(room?t.w/2+.62:radius+.85,.045,8,52);
      ring.rotation.set(Math.PI/2,0,0);
    }else{
      const padding=t.shape==='row'?.12:.61;
      const w=t.w/2+padding,h=t.h/2+padding;
      const path=new THREE.CurvePath();
      const corners=[[-w,-h],[w,-h],[w,h],[-w,h],[-w,-h]].map(([x,z])=>new THREE.Vector3(x,0,z));
      for(let j=1;j<corners.length;j++)path.add(new THREE.LineCurve3(corners[j-1],corners[j]));
      ring.geometry=new THREE.TubeGeometry(path,96,.045,6,true);
      ring.rotation.set(0,-t.rotation*Math.PI/180,0);
    }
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
    const extent=room?2*Math.max(tables[i].dx,tables[i].dy)+.5:spacing;
    camera.zoom = Math.min(controls.maxZoom, Math.max(1,Math.min(camera.top,camera.right)*1.35/extent));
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
    const index = hit && centers.findIndex((c,i) => {
      if(!room)return c.distanceTo(hit)<=radius+1;
      const t=tables[i],angle=t.rotation*Math.PI/180;
      const dx=hit.x-c.x,dz=hit.z-c.z;
      if(t.chairs.some(s=>Math.hypot(hit.x+width/2-s.x,hit.z+depth/2-s.y)<.36))return true;
      if(t.shape==='round')return Math.hypot(dx,dz)<=t.w/2+.52;
      const margin=t.shape==='row'?.15:.52;
      return Math.abs(dx*Math.cos(angle)+dz*Math.sin(angle))<=t.w/2+margin&&
        Math.abs(dz*Math.cos(angle)-dx*Math.sin(angle))<=t.h/2+margin;
    });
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
