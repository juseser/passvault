const ERRORS = {
  VALIDATION_ERROR: { status: 400, message: "Los datos enviados no son válidos." },
  INVALID_WEBHOOK_SIGNATURE: { status: 400, message: "La firma del webhook no es válida." },
  UNAUTHENTICATED: { status: 401, message: "Debes iniciar sesión." },
  INVALID_CREDENTIALS: { status: 401, message: "Correo o contraseña incorrectos." },
  FORBIDDEN: { status: 403, message: "No tienes permiso para esta operación." },
  PRODUCT_NOT_FOUND: { status: 404, message: "Producto no encontrado." },
  ORDER_NOT_FOUND: { status: 404, message: "Orden no encontrada." },
  EMAIL_TAKEN: { status: 409, message: "Ese correo ya está registrado." },
  SLUG_TAKEN: { status: 409, message: "Ese identificador de producto ya existe." },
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
