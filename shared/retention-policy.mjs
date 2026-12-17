export const retentionCategories=/** @type {const} */ (['work','audit','integrations','notifications','exports']);
export const maxRetentionDays=365000;

export function retentionReview(asOf, baseline, entity) {
  return Object.fromEntries(retentionCategories.map(category=>{
    const governing=[baseline?.[category],entity?.[category]].filter(Boolean);
    const held=governing.some(rule=>rule.holdReference!==null);
    if (!governing.length) return [category,{status:'Unconfigured',days:null,olderThan:null}];
    const days=governing.some(rule=>rule.days===null)?null:Math.max(...governing.map(rule=>rule.days));
    if (held) return [category,{status:'Held',days,olderThan:null}];
    if (days===null) return [category,{status:'Indefinite',days:null,olderThan:null}];
    const boundary=new Date(asOf+'T00:00:00Z');
    boundary.setUTCDate(boundary.getUTCDate()-days);
    return [category,{status:'Review',days,olderThan:boundary.toISOString().slice(0,10)}];
  }));
}
