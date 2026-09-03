export function requireActiveAccount(req, res, next) {
  if (req.user.status !== "active") {
    return res.status(403).json({
      success: false,
      message: "Your account is not active.",
    });
  }

  next();
}

export function requireSelf(req, res, next) {
  if (req.user.uid !== req.params.uid) {
    return res.status(403).json({
      success: false,
      message: "You can only modify your own profile.",
    });
  }

  next();
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
}
