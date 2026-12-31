// Tilted, twisting elliptical cross sections form the layered wire sculpture.
export function orbit() {
  const field = [];
  const point = (a,t) => {
    const theta = a*1.5 + 0.45;
    const r = Math.cos(t)*104, z = Math.sin(t)*48;
    const radius = 194 + r*Math.cos(theta) - z*Math.sin(theta);
    const x = radius*Math.cos(a);
    const y = radius*Math.sin(a);
    const h = r*Math.sin(theta) + z*Math.cos(theta) + 44*Math.sin(a*3);
    return [x, y*.74 - h*.68, y*.68 + h*.74];
  };
  for (let i=0;i<182;i++) {
    const a = Math.PI*2*i/182;
    const points = Array.from({length:41},(_,j) => point(a,j*Math.PI/20));
    const path = 'M'+points.map(([x,y])=>x.toFixed(1)+','+y.toFixed(1)).join('L')+'Z';
    const light = Math.round(56 + 17*Math.cos(a*3-.3) + 9*Math.sin(a));
    const hue = Math.round(229 + 15*Math.cos(a*2) + 6*Math.sin(a*4));
    field.push({z:point(a,0)[2],svg:`<path d="${path}" fill="#192659" fill-opacity=".24" stroke="hsl(${hue},100%,${light}%)" stroke-width="1.7"/>`});
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 710 624">
    <defs>
      <radialGradient id="halo"><stop stop-color="#405ff9" stop-opacity=".34"/><stop offset="1" stop-color="#273589" stop-opacity="0"/></radialGradient>
      <radialGradient id="dot" cx=".28" cy=".2" r=".8"><stop stop-color="white"/><stop offset=".47" stop-color="#d7ff92"/><stop offset="1" stop-color="#8cb74a"/></radialGradient>
      <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r=".85" fill="#aab8ff" opacity=".28"/></pattern>
    </defs>
    <rect width="710" height="624" fill="url(#grid)"/><ellipse cx="355" cy="314" rx="350" ry="310" fill="url(#halo)"/>
    <g transform="translate(363 329) rotate(-31)"><ellipse rx="374" ry="114" fill="none" stroke="#828eff" stroke-opacity=".7"/>
      ${field.sort((a,b)=>a.z-b.z).map(p=>p.svg).join('')}
      <path d="M-374 0a374 114 0 0 0 748 0" fill="none" stroke="#c4d2ff" stroke-opacity=".86"/>
      <circle cx="328" cy="54" r="18" fill="url(#dot)"/><circle cx="-324" cy="57" r="7" fill="#e5f9b8"/>
    </g>
    <g stroke="#a9b4ff" stroke-width="1.6"><path d="M83 154h21m-10-10v21M580 505h19m-9-10v21M553 79h13m-6-6v13"/></g>
  </svg>`;
}
