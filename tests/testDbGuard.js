export function resolveTestDatabaseUrl(databaseUrl) {
  const url = new URL(databaseUrl);
  const dbName = url.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    url.pathname = '/codesangam_test';
  }
  const finalName = url.pathname.replace(/^\//, '');
  if (!finalName.endsWith('_test')) {
    throw new Error(`Refusing to run tests against non-test database "${finalName}". Database name must end in "_test".`);
  }
  return url.toString();
}

export function assertTestDatabase(databaseUrl) {
  const url = new URL(databaseUrl);
  const dbName = url.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests against non-test database "${dbName}". Database name must end in "_test".`);
  }
}
