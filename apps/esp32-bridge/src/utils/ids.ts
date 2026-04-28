export function createCommandId(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}
