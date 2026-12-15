export const specificationFields = [
  ['brand', 'Brand', 'Mærke', 'Märke', 'Merke'],
  ['model', 'Model', 'Model', 'Modell', 'Modell'],
  ['reference', 'Reference', 'Reference', 'Referens', 'Referanse'],
  ['production period', 'Production period', 'Produktionsperiode', 'Tillverkningsperiod', 'Produksjonsperiode'],
  ['serial number', 'Serial number', 'Serienummer', 'Serienummer', 'Serienummer'],
  ['movement', 'Movement', 'Værk', 'Urverk', 'Urverk'],
  ['movement type', 'Movement type', 'Værktype', 'Typ av urverk', 'Type urverk'],
  ['caliber', 'Caliber', 'Kaliber', 'Kaliber', 'Kaliber'],
  ['jewels', 'Jewels', 'Juveler', 'Juveler', 'Juveler'],
  ['frequency', 'Frequency', 'Frekvens', 'Frekvens', 'Frekvens'],
  ['case diameter excluding crown', 'Diameter without crown', 'Diameter uden krone', 'Diameter utan krona', 'Diameter uten krone'],
  ['case diameter including crown', 'Diameter with crown', 'Diameter med krone', 'Diameter med krona', 'Diameter med krone'],
  ['diameter', 'Diameter', 'Diameter', 'Diameter', 'Diameter'],
  ['case', 'Case', 'Urkasse', 'Boett', 'Urkasse'],
  ['caseback', 'Caseback', 'Bagkasse', 'Boettlock', 'Baklokk'],
  ['dial', 'Dial', 'Urskive', 'Urtavla', 'Urskive'],
  ['strap', 'Strap', 'Rem', 'Armband', 'Rem'],
  ['bracelet', 'Bracelet', 'Lænke', 'Länk', 'Lenke'],
  ['features', 'Features', 'Funktioner', 'Funktioner', 'Funksjoner'],
  ['country of manufacture', 'Country of manufacture', 'Fremstillingsland', 'Tillverkningsland', 'Produksjonsland'],
] as const;

export function extractWatchSpecifications(description?: string) {
  if (!description) return [];
  const heading = /\b(?:specifications|specifikationer)\s*:/i.exec(description);
  let text = heading ? description.slice(heading.index + heading[0].length) : description;
  text = text.split(/(?:cosmetic condition|mechanical condition|shipping|condition notes|service history)\s*:/i)[0];
  // Match named fields, including API descriptions whose line breaks were removed.
  const names = specificationFields.map(f => f[0]).sort((a,b)=>b.length-a.length).join('|');
  const pattern = new RegExp('(?:^|[\\s•])(' + names + ')\\s*:', 'gi');
  const matches = [...text.matchAll(pattern)];
  const seen = new Set<string>();
  return matches.flatMap((match,index) => {
    const key = match[1].toLowerCase();
    const value = text.slice(match.index! + match[0].length, matches[index+1]?.index ?? text.length).replace(/^[\s•]+|[\s•]+$/g,'').trim();
    if (!value || seen.has(key)) return [];
    seen.add(key);
    return [{ key, value, labels: specificationFields.find(f => f[0] === key)! }];
  });
}
