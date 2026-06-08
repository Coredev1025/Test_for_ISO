export function toSafeMongoScalar(value, label) {
  if (value == null || value === '') {
    throw new Error(`${label} is required`);
  }
  if (typeof value === 'object') {
    throw new Error(`Invalid ${label}`);
  }
  return String(value);
}
