import { Request, Response, NextFunction } from "express";
import { AuthService } from "../services/authService";
import { AccountDeletionService } from "../services/accountDeletionService";
import { AuthenticatedRequest } from "../middleware/auth";
import { AppError } from "../errors/AppError";

export async function register(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.header("User-Agent") || null;
    const { user, token, refreshToken } = await AuthService.register(
      req.body,
      userAgent,
    );
    res.status(201).json({
      success: true,
      message: "Account created successfully",
      token,
      refreshToken,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function login(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.header("User-Agent") || null;
    const { user, token, refreshToken } = await AuthService.login(
      req.body.email,
      req.body.password,
      userAgent,
    );
    res.status(200).json({
      success: true,
      message: "Logged in successfully",
      token,
      refreshToken,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function googleAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.header("User-Agent") || null;
    const { user, token, refreshToken } = await AuthService.loginWithGoogle(
      req.body.idToken,
      userAgent,
    );
    res.status(200).json({
      success: true,
      message: "Google authentication successful",
      token,
      refreshToken,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function refresh(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.header("User-Agent") || null;
    const { token, refreshToken, user } = await AuthService.refreshSession(
      req.body.refreshToken,
      userAgent,
    );
    res.status(200).json({
      success: true,
      token,
      refreshToken,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function logout(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await AuthService.logout(req.body?.refreshToken);
    res.status(200).json({
      success: true,
      message: "Signed out successfully",
    });
  } catch (err) {
    next(err);
  }
}

export async function logoutAll(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }
    await AuthService.logoutAll(req.user.id);
    res.status(200).json({
      success: true,
      message: "Signed out from all devices",
    });
  } catch (err) {
    next(err);
  }
}

export async function getMe(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }

    const user = await AuthService.getUserProfile(req.user.id);
    res.status(200).json({ success: true, user });
  } catch (err) {
    next(err);
  }
}

export async function updateProfile(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }

    const user = await AuthService.updateUserProfile(req.user.id, req.body);
    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function changePassword(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }

    const oldPassword = req.body.oldPassword || req.body.old_password;
    const newPassword = req.body.newPassword || req.body.new_password;
    if (!oldPassword || !newPassword) {
      throw new AppError(
        "Both current password and new password are required",
        400,
      );
    }

    const userAgent = req.header("User-Agent") || null;
    const { token, refreshToken } = await AuthService.changePassword(
      req.user.id,
      oldPassword,
      newPassword,
      { userAgent, deviceHint: userAgent },
    );

    res.status(200).json({
      success: true,
      message: "Password changed successfully",
      token,
      refreshToken,
    });
  } catch (err) {
    next(err);
  }
}

export async function requestVerifyEmail(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }
    const result = await AuthService.requestEmailVerification(req.user.id);
    if (result.alreadyVerified) {
      res.status(200).json({
        success: true,
        alreadyVerified: true,
        message: "Email address is already verified.",
      });
      return;
    }
    res.status(200).json({
      success: true,
      alreadyVerified: false,
      cooldownSeconds: result.cooldownSeconds,
      message: "Verification code sent. Please check your inbox and spam folder.",
    });
  } catch (err) {
    next(err);
  }
}

export async function confirmVerifyEmail(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }
    const { user } = await AuthService.confirmEmailVerification(
      req.user.id,
      req.body.code,
    );
    res.status(200).json({
      success: true,
      message: "Email address verified successfully.",
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function forgotPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await AuthService.forgotPassword(req.body.email);
    // Always return identical 202 body whether or not account exists
    res.status(202).json({
      success: true,
      message:
        "If an account exists for that email, a 6-digit reset code has been sent. Please check your inbox and spam folder.",
    });
  } catch (err) {
    next(err);
  }
}

export async function resetPassword(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userAgent = req.header("User-Agent") || null;
    await AuthService.resetPassword(
      req.body.email,
      req.body.code,
      req.body.newPassword,
      { deviceHint: userAgent },
    );
    res.status(200).json({
      success: true,
      message:
        "Password reset successfully. All active sessions have been signed out.",
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteAccount(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }
    const result = await AccountDeletionService.requestDeletion(req.user.id, {
      password: req.body?.password,
      confirmEmail: req.body?.confirmEmail,
      reason: req.body?.reason,
    });
    res.status(202).json({
      success: true,
      status: result.status,
      scheduledFor: result.scheduledFor,
      graceDays: result.graceDays,
      message:
        "Your account deletion request has been submitted for admin review with a 7-day grace window. You can cancel anytime before it is finalized.",
    });
  } catch (err) {
    next(err);
  }
}

export async function cancelDeletionRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError("Unauthorized", 401);
    }
    const result = await AccountDeletionService.cancelDeletionRequest(
      req.user.id,
    );
    res.status(200).json({
      success: true,
      status: result.status,
      message: "Your account deletion request has been cancelled.",
    });
  } catch (err) {
    next(err);
  }
}
