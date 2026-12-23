// Turns the AI's raw reading into final values. The AI reads, this code calculates.
// The same function is pasted into the n8n "Parse AI" nodes, so the evals test the real logic.
// Port (UN/LOCODE) and airport (IATA) codes. An unknown code is left as written for the team.
const PORTS = {"AEJEA": "Jebel Ali", "AEDXB": "Dubai", "AESHJ": "Sharjah", "AEAUH": "Abu Dhabi", "AEKHL": "Khalifa Port", "AERKT": "Ras Al Khaimah", "AEFJR": "Fujairah", "AEKLF": "Khor Fakkan", "AEAJM": "Ajman", "SAJED": "Jeddah", "SADMM": "Dammam", "SARUH": "Riyadh", "OMSOH": "Sohar", "OMSLL": "Salalah", "OMMCT": "Muscat", "QAHMD": "Hamad Port", "QADOH": "Doha", "KWSWK": "Shuwaikh", "KWSAA": "Shuaiba", "BHBAH": "Bahrain", "BHKBS": "Khalifa Bin Salman Port", "INNSA": "Nhava Sheva", "INMUN": "Mundra", "INMAA": "Chennai", "INBOM": "Mumbai", "INDEL": "Delhi", "INCOK": "Cochin", "PKKHI": "Karachi", "PKBQM": "Port Qasim", "LKCMB": "Colombo", "BDCGP": "Chittagong", "CNSHA": "Shanghai", "CNSZX": "Shenzhen", "CNYTN": "Yantian", "CNNGB": "Ningbo", "CNTAO": "Qingdao", "CNXMN": "Xiamen", "CNCAN": "Guangzhou", "HKHKG": "Hong Kong", "SGSIN": "Singapore", "MYPKG": "Port Klang", "THLCH": "Laem Chabang", "VNSGN": "Ho Chi Minh City", "IDJKT": "Jakarta", "JPTYO": "Tokyo", "KRPUS": "Busan", "GBFXT": "Felixstowe", "GBSOU": "Southampton", "GBLGP": "London Gateway", "GBLON": "London", "GBLIV": "Liverpool", "NLRTM": "Rotterdam", "DEHAM": "Hamburg", "DEBRV": "Bremerhaven", "BEANR": "Antwerp", "FRLEH": "Le Havre", "ESVLC": "Valencia", "ESBCN": "Barcelona", "ITGOA": "Genoa", "TRIST": "Istanbul", "TRMER": "Mersin", "EGALY": "Alexandria", "EGPSD": "Port Said", "KEMBA": "Mombasa", "TZDAR": "Dar es Salaam", "DJJIB": "Djibouti", "NGAPP": "Apapa, Lagos", "NGTIN": "Tin Can Island, Lagos", "NGLOS": "Lagos", "NGONN": "Onne", "GHTEM": "Tema", "ZADUR": "Durban", "ZACPT": "Cape Town", "USNYC": "New York", "USLAX": "Los Angeles", "USLGB": "Long Beach", "USHOU": "Houston", "AUSYD": "Sydney", "AUMEL": "Melbourne", "BRSSZ": "Santos", "DXB": "Dubai", "DWC": "Dubai World Central", "SHJ": "Sharjah", "AUH": "Abu Dhabi", "DOH": "Doha", "BAH": "Bahrain", "KWI": "Kuwait", "MCT": "Muscat", "RUH": "Riyadh", "JED": "Jeddah", "DMM": "Dammam", "BOM": "Mumbai", "DEL": "Delhi", "MAA": "Chennai", "COK": "Cochin", "KHI": "Karachi", "LHE": "Lahore", "ISB": "Islamabad", "DAC": "Dhaka", "CMB": "Colombo", "KTM": "Kathmandu", "LHR": "London Heathrow", "LGW": "London Gatwick", "MAN": "Manchester", "CDG": "Paris", "FRA": "Frankfurt", "AMS": "Amsterdam", "IST": "Istanbul", "CAI": "Cairo", "NBO": "Nairobi", "ADD": "Addis Ababa", "LOS": "Lagos", "ABV": "Abuja", "PHC": "Port Harcourt", "ACC": "Accra", "JNB": "Johannesburg", "EBB": "Entebbe", "DAR": "Dar es Salaam", "HKG": "Hong Kong", "PVG": "Shanghai", "CAN": "Guangzhou", "SIN": "Singapore", "KUL": "Kuala Lumpur", "BKK": "Bangkok", "JFK": "New York", "LAX": "Los Angeles", "YYZ": "Toronto", "SVO": "Moscow", "DME": "Moscow"};
// Sea container sizes. Plain "containers" or "20 ft long" must not match.
const SEA_BOX = /(?<!\d)(20|40|45)\s?(gp|hc|hq|dc|dv|rf)\b|(?<!\d)(20|40|45)\s?(ft|feet|foot|')\s*(\w+\s)?(container|cntr)|\b(fcl|teu)\b/i;

function normalizeShipment(ai, text) {
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) <= 0) ? null : Number(v);
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  const TERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
  const PER_KG = { kg: 1, lb: 0.45359237, ton: 1000 };

  const pieces = num(ai.pieces);
  let weight_kg = num(ai.weight_value);
  if (weight_kg !== null) {
    weight_kg *= PER_KG[ai.weight_unit] || 1;
    if (ai.weight_is_per_piece === true && pieces) weight_kg *= pieces;
    weight_kg = round(weight_kg, 1);
  }

  let volume_cbm = num(ai.volume_cbm);
  const d = Array.isArray(ai.dimensions_cm) ? ai.dimensions_cm.map(num) : [];
  if (volume_cbm === null && d.length === 3 && d.every(Boolean)) {
    volume_cbm = round(d[0] * d[1] * d[2] * (pieces || 1) / 1e6, 2);
  }

  const term = String(ai.incoterm || '').toUpperCase().trim();
  const incoterm = TERMS.includes(term) ? term : '';
  const conflict = ai.mode_conflict === true || (ai.mode === 'air' && ai.multiple_shipments !== true && SEA_BOX.test(`${text || ''} ${ai.cargo || ''}`));
  const mode = conflict ? 'unknown' : (ai.mode || 'unknown');

  // "To the door" is a delivery term, not a place
  const place = v => /^(the |my |our )?(door|home|house|shop|office|warehouse|address)$|^(ال)?(باب|بيت|منزل)$/i.test(String(v || '').trim()) ? '' : (PORTS[String(v || '').trim().toUpperCase()] || String(v || '').trim());
  let origin = place(ai.origin), destination = place(ai.destination);
  // "INNSA-AEKHL" with nothing read: if the message has exactly two known 5-letter codes, they are the route
  if (!origin && !destination) {
    const codes = (String(text || '').toUpperCase().match(/\b[A-Z]{5}\b/g) || []).filter(x => PORTS[x]);
    if (codes.length === 2) [origin, destination] = codes.map(x => PORTS[x]);
  }

  const missing = [];
  if (!origin) missing.push('origin');
  if (!destination) missing.push('destination');
  if (weight_kg === null && volume_cbm === null && ai.cargo_type !== 'vehicle') missing.push('weight_or_volume');
  if (!incoterm && mode !== 'courier') missing.push('incoterm');
  if (conflict) missing.push('mode_conflict');

  return { origin, destination, mode, mode_conflict: conflict, pieces, per_piece: ai.weight_is_per_piece === true, volume_from_dimensions: num(ai.volume_cbm) === null && volume_cbm !== null, weight_kg, volume_cbm, incoterm, missing,
    dangerous_goods: ai.dangerous_goods === true, multiple_shipments: ai.multiple_shipments === true };
}
if (typeof module !== 'undefined') module.exports = { normalizeShipment };
