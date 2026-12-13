// What went wrong, as a thrown Error's message or as any other thrown value's string.
export function errorMessage (error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
