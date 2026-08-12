function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function evaluateLocation(puLat, puLon, agentLat, agentLon, maxDistanceMeters) {
  const max = Number(maxDistanceMeters || process.env.GPS_MAX_DISTANCE_METERS || 500);

  if (
    [puLat, puLon, agentLat, agentLon].some(
      (v) => v === null || v === undefined || Number.isNaN(Number(v))
    )
  ) {
    return {
      status: 'flagged',
      distanceFromPuMeters: null,
      reason: 'Missing coordinates for comparison',
    };
  }

  const distance = haversineDistanceMeters(
    Number(puLat),
    Number(puLon),
    Number(agentLat),
    Number(agentLon)
  );

  return {
    status: distance <= max ? 'verified' : 'flagged',
    distanceFromPuMeters: Math.round(distance * 100) / 100,
    maxDistanceMeters: max,
    reason: distance <= max ? 'Within acceptable range' : 'Too far from polling unit',
  };
}

module.exports = { haversineDistanceMeters, evaluateLocation };
