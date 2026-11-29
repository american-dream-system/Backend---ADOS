const { check } = require("express-validator");
const validatorMiddleware = require("../../middlewares/validatorMiddlewar");
const guestModel = require("./model");
const { normalizePhone, PHONE_RE } = require("../../utils/accountRules");

// @desc التحقق من صحة بيانات إنشاء ضيف جديد
const createGuestValidator = [
    check("name")
        .notEmpty().withMessage("اسم الضيف مطلوب")
        .custom((v) => String(v).trim().length >= 3).withMessage("يجب ألا يقل اسم الضيف عن 3 أحرف / The name must be at least 3 characters"),

    check("phone")
        .notEmpty().withMessage("رقم الهاتف مطلوب / Phone number is required")
        .bail()
        .custom((val) => PHONE_RE.test(normalizePhone(val))).withMessage("يجب إدخال رقم هاتف مصري صالح (11 رقم) / Enter a valid Egyptian mobile number (11 digits)")
        .bail()
        .custom(async (val) => {
            const existing = await guestModel.findOne({ phone: normalizePhone(val) }).select("_id").lean();
            if (existing) {
                throw new Error("رقم الهاتف مسجل بالفعل لضيف آخر / This phone number is already registered");
            }
            return true;
        }),

    check("age")
        .notEmpty().withMessage("العمر مطلوب / Age is required")
        .bail()
        .custom((val) => /^\d{1,3}$/.test(String(val).trim()) && Number(val) >= 1 && Number(val) <= 120).withMessage("العمر غير صالح / Enter a valid age"),

    check("gender")
        .notEmpty().withMessage("النوع مطلوب")
        .isIn(["male", "female"]).withMessage("النوع يجب أن يكون إما ذكر (male) أو أنثى (female)"),

    check("children")
        .optional()
        .isArray().withMessage("بيانات الأطفال يجب أن تكون في شكل قائمة (مصفوفة)"),

    check("children.*.name")
        .optional()
        .notEmpty().withMessage("اسم الطفل مطلوب"),

    check("children.*.age")
        .optional()
        .notEmpty().withMessage("عمر الطفل مطلوب"),

    check("children.*.gender")
        .optional()
        .isIn(["male", "female"]).withMessage("نوع الطفل يجب أن يكون إما ذكر (male) أو أنثى (female)"),

    validatorMiddleware
];

// @desc التحقق من صحة جلب ضيف بواسطة المعرف
const getGuestValidator = [
    check("id")
        .isMongoId().withMessage("معرف الضيف غير صالح"),

    validatorMiddleware
];

// @desc التحقق من صحة تعديل بيانات الضيف
const updateGuestValidator = [
    check("id")
        .isMongoId().withMessage("معرف الضيف غير صالح"),

    check("name")
        .optional()
        .isLength({ min: 3 }).withMessage("يجب ألا يقل اسم الضيف عن 3 أحرف"),

    check("phone")
        .optional()
        .custom((val) => PHONE_RE.test(normalizePhone(val))).withMessage("يجب إدخال رقم هاتف مصري صالح (11 رقم) / Enter a valid Egyptian mobile number (11 digits)")
        .bail()
        .custom(async (val, { req }) => {
            const taken = await guestModel.findOne({ phone: normalizePhone(val), _id: { $ne: req.params.id } }).select("_id").lean();
            if (taken) throw new Error("رقم الهاتف مسجل بالفعل لضيف آخر / This phone number is already registered");
            return true;
        }),

    check("gender")
        .optional()
        .isIn(["male", "female"]).withMessage("النوع يجب أن يكون إما ذكر (male) أو أنثى (female)"),

    validatorMiddleware
];

// @desc التحقق من صحة إيقاف ضيف (السبب مطلوب)
const blockGuestValidator = [
    check("id")
        .isMongoId().withMessage("معرف الضيف غير صالح"),

    check("reason")
        .isString().withMessage("سبب الإيقاف مطلوب / A reason is required")
        .bail()
        .custom((v) => v.trim().length >= 3 && v.trim().length <= 300).withMessage("سبب الإيقاف مطلوب (3 إلى 300 حرف) / A reason is required (3 to 300 characters)"),

    validatorMiddleware
];

// @desc التحقق من صحة حذف ضيف
const deleteGuestValidator = [
    check("id")
        .isMongoId().withMessage("معرف الضيف غير صالح"),

    validatorMiddleware
];

module.exports = {
    createGuestValidator,
    getGuestValidator,
    updateGuestValidator,
    deleteGuestValidator,
    blockGuestValidator
};
