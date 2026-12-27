const cities = new Map([
  ['Bengaluru', [12.97, 77.59]], ['Chennai', [13.08, 80.27]],
  ['Delhi', [28.61, 77.21]], ['Hyderabad', [17.39, 78.49]],
  ['Mumbai', [19.08, 72.88]], ['Pune', [18.52, 73.86]],
])

export function conditions(current) {
  const {temperature_2m: degrees, precipitation: mm} = current ?? {}
  if (!Number.isFinite(degrees) || !Number.isFinite(mm) || mm < 0) return null
  const temp = Math.round(degrees) + '°C'
  if (mm > 0) return {temp, en:'rainy', hi:'बारिश', match:/vada|pav bhaji|noodles|sambar|khichdi|paratha/i}
  if (degrees >= 30) return {temp, en:'hot', hi:'गर्मी', match:/salad|lemon rice|fruit custard|sprouts|rasmalai/i}
  if (degrees <= 18) return {temp, en:'cool', hi:'ठंड', match:/khichdi|dal makhani|sambar|paratha|biryani|pav bhaji/i}
  return {temp, en:'mild', hi:'सुहाना मौसम', match:null}
}

export function weatherClient(request = fetch) {
  const cache = new Map()
  async function load([latitude,longitude]) {
    const params = new URLSearchParams({latitude,longitude,current:'temperature_2m,precipitation'})
    try {
      const response = await request('https://api.open-meteo.com/v1/forecast?' + params,
        {signal:AbortSignal.timeout(2500)})
      return response.ok ? conditions((await response.json()).current) : null
    } catch {
      return null
    }
  }
  return async city => {
    if (!cities.has(city)) return null
    const entry = cache.get(city)
    if (entry?.until > Date.now()) return entry.value
    const value = load(cities.get(city))
    cache.set(city, {value, until:Date.now()+900000})
    if (!await value) cache.set(city, {value, until:Date.now()+60000})
    return value
  }
}
