import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, approve, table, practice } from '../components/operations.mjs';
import { venueModel, warnings, shapes, chairsInZone } from '../components/venue-model.mjs';
import { chartDocument, encodeChart, paginate, papers, sections } from '../components/print-model.mjs';

test('scaled geometry keeps seats distinct on all shapes, with previews independent of the revision',()=>{
  const p=blank();
  for(const shape of Object.keys(shapes)){
    for(const n of [1,2,3,8,11,30]){
      p.tables=[{...table(p,n,shape),xMetres:12,yMetres:10,rotation:73}];
      const model=venueModel(p,{id:p.tables[0].id,x:18,y:6});
      assert.equal(model.tables[0].x,18);
      assert.equal(p.tables[0].xMetres,12);
      const chairs=[...model.seats.values()];
      assert.ok(chairs.every(c=>Number.isFinite(c.x+c.y)));
      assert.equal(new Set(chairs.map(c=>[c.x,c.y].join(','))).size,n);
    }
  }
  p.tables=[table(p,8,'round',0)];
  p.amenities=[{id:'a',type:'band',xMetres:10,yMetres:10}];
  assert.equal(warnings(venueModel(p)).length,0);
  assert.match(warnings(venueModel(p,{id:'a',x:1.5,y:1.5}))[0].message,/overlap/);
});

test('revisioned menus, cards, private fields and portable copies agree after a move',()=>{
  const p=blank();
  p.tables=[table(p,2),table(p,2,'round',1)];
  p.guests=['Dee','=Jai'].map((name,i)=>({id:'g'+i,name,meal:'Jain',interests:['Music'],notes:'private',dietary:'No nuts',rsvp:'confirmed'}));
  p.assignments={g0:p.tables[0].chairs[0].id,g1:p.tables[0].chairs[1].id};
  p.revision=1;
  approve(p);
  p.assignments.g1=p.tables[1].chairs[0].id;
  p.revision++;
  const approved=chartDocument(p),draft=chartDocument(p,true);
  assert.deepEqual(approved.tables[0].card.sharedTags,['music']);
  assert.deepEqual(draft.tables[0].card.sharedTags,[]);
  assert.equal(approved.tables[0].meals,'Jain × 2');
  assert.equal(draft.tables[0].meals,'Jain × 1');
  assert.equal(draft.tables[1].meals,'Jain × 1');
  assert.equal(draft.meals,approved.meals);
  assert.equal(draft.status,'DRAFT');
  approve(p);
  const final=chartDocument(p);
  assert.equal(final.guests.find(g=>g.id==='g1').table,'Table 2');
  assert.equal(final.revision,2);
  assert.doesNotMatch(JSON.stringify(final),/private/);
  assert.doesNotMatch(encodeChart(final,'markdown'),/No nuts/);
  assert.match(encodeChart(final,'csv'),/"'=Jai"/);
});

test('practice layout has room labels, held pins and 397 complete physical cards for every paper size',()=>{
  const p=practice();
  const model=venueModel(p);
  assert.equal(model.amenities[0].name,'Band / speakers');
  assert.equal([...model.seats.values()].filter(c=>c.guest?.pin).length,7);
  const doc=chartDocument(p);
  for(const [w,h] of Object.values(papers)) for(const [width,height] of [[w,h],[h,w]]) {
    const pages=paginate(doc,sections,width,height,[...model.groups]);
    assert.equal(pages.filter(page=>page.section==='place').flatMap(page=>page.cards).length,397);
    for(const page of pages.filter(page=>page.cards)) {
      assert.ok(page.w*page.cols<width);
      assert.ok(Math.ceil(page.cards.length/page.cols)*page.h<height);
    }
  }
});

test('chair offsets rotate with the table, preserving its neighbour order and seat identities',()=>{
  const p=blank();
  const t={...table(p,3,'row'),xMetres:5,yMetres:4,rotation:90};
  p.tables=[t];
  Object.assign(t.chairs[0],{localXMetres:2,localYMetres:1});
  const model=venueModel(p);
  const seat=model.seats.get(t.chairs[0].id);
  assert.equal(seat.x,4);
  assert.equal(seat.y,6);
  assert.deepEqual(model.tables[0].chairs.map(c=>c.id),t.chairs.map(c=>c.id));
  t.chairs[0].localXMetres=-7;
  assert.match(warnings(venueModel(p))[0].message,/outside/);
});

test('a zone can cover chairs without causing overlaps or silently marking them warm',()=>{
  const p=blank();
  p.tables=[{...table(p,3,'row'),xMetres:3,yMetres:4}];
  p.amenities=[{id:'zone',type:'warm_zone',xMetres:3,yMetres:4,widthMetres:2,heightMetres:.5,rotation:90}];
  const model=venueModel(p);
  const covered=chairsInZone(model.amenities[0],model.seats);
  assert.equal(covered.length,1);
  assert.equal(covered[0].warm,false);
  assert.deepEqual(warnings(model),[]);
});
