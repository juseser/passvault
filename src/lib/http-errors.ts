const ERRORS = {
  VALIDATION_ERROR: { status: 400, message: "Los datos enviados no son válidos." },
  INVALID_CREDENTIALS: { status: 401, message: "Correo o contraseña incorrectos." },
  EMAIL_TAKEN: { status: 409, message: "Ese correo ya está registrado." },
  SERVER_MISCONFIGURED: { status: 500, message: "El servicio no está configurado correctamente." },
  INTERNAL_ERROR: { status: 500, message: "Se ha producido un error inesperado." },
} as const;

export const errorResponse = (code: keyof typeof ERRORS): Response => {
  const { status, message } = ERRORS[code];
  return Response.json({ error: { code, message } }, { status });
};

/** Registra solo el nombre y el código: el mensaje puede contener datos de la petición. */
export const unexpectedError = (error: unknown): Response => {
  const { name, code } = (error ?? {}) as { name?: string; code?: string };
  console.error("Error inesperado en la API:", name, code);
  return errorResponse("INTERNAL_ERROR");
};
