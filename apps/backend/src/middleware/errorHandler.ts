import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/AppError";
import { SystemLogService } from "../services/systemLogService";
import { captureBackendException } from "../config/sentry";

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const metadata = {
    url: _req.originalUrl || _req.url,
    method: _req.method,
    ip: _req.ip,
  };

  if (err instanceof AppError) {
    const errCode = err.code ?? (err as any).code;
    if (err.statusCode >= 500) {
      SystemLogService.recordLog(
        "CRASH",
        "errorHandler",
        err.message,
        err.stack,
        metadata,
      );
      captureBackendException(err, {
        source: "errorHandler",
        method: metadata.method,
        url: metadata.url,
        statusCode: err.statusCode,
      });
    } else if (errCode === "TOKEN_ALREADY_ROTATED") {
      // Benign concurrent token refresh inside 10s grace window — log at INFO, not WARN
      SystemLogService.recordLog(
        "INFO",
        "errorHandler",
        err.message,
        undefined,
        metadata,
      );
    } else {
      SystemLogService.recordLog(
        "WARN",
        "errorHandler",
        err.message,
        undefined,
        metadata,
      );
    }
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      message: err.message,
      ...(typeof errCode === "string" && errCode ? { code: errCode } : {}),
      details: err.details || null,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (err.name === "MulterError") {
    const multerCode = (err as any).code;
    const statusCode = multerCode === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message =
      multerCode === "LIMIT_FILE_SIZE"
        ? "Uploaded file exceeds maximum allowed size"
        : err.message || "Invalid file upload";
    SystemLogService.recordLog(
      "WARN",
      "errorHandler.multer",
      message,
      undefined,
      metadata,
    );
    res.status(statusCode).json({
      success: false,
      error: message,
      message,
      details: null,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  // Unhandled internal server error / crash
  console.error("[CRITICAL ERROR]", err);
  SystemLogService.recordLog(
    "CRASH",
    "errorHandler.unhandled",
    err.message,
    err.stack,
    metadata,
  );
  captureBackendException(err, {
    source: "errorHandler.unhandled",
    method: metadata.method,
    url: metadata.url,
    statusCode: 500,
  });
  res.status(500).json({
    success: false,
    error: "Internal server error",
    message: "Internal server error",
    details: process.env.NODE_ENV === "development" ? err.message : null,
    timestamp: new Date().toISOString(),
  });
}
