export async function failure(operation: Promise<unknown>): Promise<Error> {
  try {
    await operation;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error("Expected an Error failure.");
  }
  throw new Error("Expected the operation to fail.");
}
