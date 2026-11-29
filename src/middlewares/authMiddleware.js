const { verifyToken } = require("../utils/token");
const guestModel = require("../modules/guests/model");

// @desc Middleware to protect routes for authenticated guests
const protectGuest = async (req, res, next) => {
    try {
        let token;
        if (
            req.headers.authorization &&
            req.headers.authorization.startsWith("Bearer")
        ) {
            token = req.headers.authorization.split(" ")[1];
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "يرجى تسجيل الدخول للوصول إلى هذا المسار (رمز التحقق غير موجود)"
            });
        }

        let decoded;
        try {
            decoded = verifyToken(token);
        } catch (err) {
            return res.status(401).json({
                success: false,
                message: "جلسة العمل غير صالحة أو منتهية، يرجى تسجيل الدخول مجدداً"
            });
        }

        const currentGuest = await guestModel.findById(decoded.id);
        if (!currentGuest) {
            return res.status(401).json({
                success: false,
                message: "المستخدم صاحب هذا الرمز لم يعد موجوداً"
            });
        }

        // A blocked account has no session: every token it holds stops working at once
        if (currentGuest.isBlocked) {
            return res.status(403).json({
                success: false,
                code: "ACCOUNT_BLOCKED",
                message: "هذا الحساب موقوف، يرجى التواصل مع الإدارة / This account is blocked, please contact the administration"
            });
        }

        // A password change ends every session that began before it
        if (currentGuest.passwordChangedAt && decoded.iat && decoded.iat * 1000 < currentGuest.passwordChangedAt.getTime() - 1000) {
            return res.status(401).json({
                success: false,
                message: "تم تغيير كلمة المرور، يرجى تسجيل الدخول مجدداً"
            });
        }

        req.guest = currentGuest;
        next();
    } catch (error) {
        next(error);
    }
};

// @desc Middleware to restrict access based on role(s) (Scalable RBAC)
const allowedTo = (...roles) => {
    return (req, res, next) => {
        const currentUser = req.guest || req.user;
        if (!currentUser) {
            return res.status(401).json({
                success: false,
                message: "يرجى تسجيل الدخول أولاً للتحقق من الصلاحيات"
            });
        }

        if (!roles.includes(currentUser.role)) {
            return res.status(403).json({
                success: false,
                message: `غير مصرح لك بالوصول إلى هذا الإجراء (الصلاحيات المسموحة: ${roles.join(", ")})`
            });
        }

        next();
    };
};

// Admin-only guard: 401 without a valid token, 403 for a non-admin account
const adminOnly = [protectGuest, allowedTo("admin")];

module.exports = { protectGuest, allowedTo, adminOnly };
