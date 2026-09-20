import type { SheetPart } from './feudal3dSheet';

export type SheetHistoryFeature = {
  id: number;
  name: string;
  type: 'baseFlange' | 'edgeFlange' | 'cut' | 'fillet' | 'linearPattern';
  sourceType?: string;
  suppressed?: boolean;
  regions?: number[];
  holes?: {regionId: number; index: number}[];
  radius?: number;
  diameter?: number;
  throughAll?: boolean;
  pattern?: { count: number; spacing: number; direction: number[]; seedRegionId: number; seedHoleIndex?: number; memberIds: number[] };
  dependsOn?: number[];
};

/** History operates on the saved seed profiles; repeated instances are regenerated on every build. */
export function resolveSheetHistory(part: SheetPart): SheetPart {
  if (!part.history?.length) return part;
  const result: SheetPart = {...part, holes: structuredClone(part.holes ?? []), flanges: structuredClone(part.flanges)};
  const holesOf = (id: number) => id === 0 ? result.holes! : result.flanges.find(f => f.id === id)?.holes;
  for (const f of part.history) {
    if (f.suppressed) continue;
    if (f.type === 'cut' && f.diameter != null) for (const target of f.holes ?? []) {
      const holes = holesOf(target.regionId), loop = holes?.[target.index];
      if (!loop?.length) continue;
      const cx=(Math.min(...loop.map(p=>p[0]))+Math.max(...loop.map(p=>p[0])))/2;
      const cy=(Math.min(...loop.map(p=>p[1]))+Math.max(...loop.map(p=>p[1])))/2;
      holes![target.index]=Array.from({length:96},(_,i)=>[cx+f.diameter!/2*Math.cos(i*Math.PI/48),cy+f.diameter!/2*Math.sin(i*Math.PI/48)]);
    }
    if (f.type === 'fillet' && f.radius != null) for (const id of f.regions ?? []) {
      const flange=result.flanges.find(fl=>fl.id===id);
      if (!flange?.contour) continue;
      const width=Math.max(...flange.contour.map(p=>p[0])), length=flange.length;
      const r=Math.min(f.radius,width/2,length);
      const contour=[[0,0],[width,0],[width,length-r]];
      for(let i=1;i<=24;i++){const a=i*Math.PI/48;contour.push([width-r+r*Math.cos(a),length-r+r*Math.sin(a)]);}
      contour.push([r,length]);
      for(let i=1;i<=24;i++){const a=Math.PI/2+i*Math.PI/48;contour.push([r+r*Math.cos(a),length-r+r*Math.sin(a)]);}
      flange.contour=contour;
    }
    const pattern=f.pattern;
    if(f.type !== 'linearPattern' || !pattern) continue;
    const {seedRegionId,seedHoleIndex,memberIds,spacing,direction}=pattern;
    const count=Math.max(1,Math.min(100,Math.round(pattern.count)));
    if(seedHoleIndex != null){
      const holes=holesOf(seedRegionId);if(!holes?.[seedHoleIndex])continue;
      const seed=structuredClone(holes[seedHoleIndex]);
      // Keep stable slots so subsequent cuts and selection references do not shift.
      for(const id of memberIds) holes[id]=[];
      for(let i=1;i<count;i++) holes[memberIds[i-1] ?? holes.length]=seed.map(p=>[p[0]+direction[0]*spacing*i,p[1]+direction[1]*spacing*i]);
    }else{
      const seed=result.flanges.find(fl=>fl.id===seedRegionId);if(!seed?.attachment)continue;
      result.flanges=result.flanges.filter(fl=>fl.id===seed.id || (!memberIds.includes(fl.id) && Math.floor(fl.id/1000)!==f.id));
      for(let i=1;i<count;i++){
        const clone=structuredClone(seed);clone.id=memberIds[i-1] ?? f.id*1000+i;clone.name=`${seed.name} (${i+1})`;
        for(const p of [clone.attachment!.a,clone.attachment!.b]){p[0]+=direction[0]*spacing*i;p[1]+=direction[1]*spacing*i;}
        result.flanges.push(clone);
      }
    }
  }
  return result;
}

/** Seed plus each regenerated copy, in pattern order. Used by debug/code bbox dumps. */
export function sheetPatternInstances(f: SheetHistoryFeature): {id:number; region:number; hole:number}[] {
  if(f.type!=='linearPattern' || !f.pattern) return [];
  const p=f.pattern;
  const count=Math.max(1,Math.min(100,Math.round(p.count)));
  const extraBase=p.seedHoleIndex!=null ? Math.max(p.seedHoleIndex,...p.memberIds,-1)+1 : 0;
  const out:{id:number; region:number; hole:number}[]=[];
  for(let i=0;i<count;i++){
    if(p.seedHoleIndex!=null){
      const hole=i===0?p.seedHoleIndex:(p.memberIds[i-1] ?? extraBase+(i-1-p.memberIds.length));
      out.push({id:hole, region:p.seedRegionId, hole});
    }else{
      const id=i===0?p.seedRegionId:(p.memberIds[i-1] ?? f.id*1000+i);
      out.push({id, region:id, hole:-1});
    }
  }
  return out;
}

export function matchesSheetFeature(f: SheetHistoryFeature, region: number, hole: number, rounded: number): boolean {
  if(f.suppressed)return false;
  if(f.type==='cut') return !!f.holes?.some(h=>h.regionId===region && h.index===hole);
  if(f.type==='fillet') return !!f.regions?.includes(region) && rounded===1;
  if(f.type==='linearPattern' && f.pattern){
    const p=f.pattern;
    if(p.seedHoleIndex!=null){
      const maxOriginal=Math.max(p.seedHoleIndex,...p.memberIds);
      const extraCount=Math.max(0,p.count-1-p.memberIds.length);
      return region===p.seedRegionId && (hole===p.seedHoleIndex || p.memberIds.includes(hole) || (hole>maxOriginal && hole<=maxOriginal+extraCount));
    }
    return region===p.seedRegionId || p.memberIds.includes(region) || Math.floor(region/1000)===f.id;
  }
  return !!f.regions?.includes(region);
}
