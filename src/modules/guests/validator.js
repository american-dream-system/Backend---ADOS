const { check } = require("express-validator");
const validatorMiddleware = require("../../middlewares/validatorMiddlewar");
const guestModel = require("./model");
const { normalizePhone, PHONE_RE } = require("../../utils/accountRules");
const { sanitizeChildren } = require("../../utils/childRules");

const PHONE_DIGITS_MSG = "رقم الهاتف يجب أن يكون 11 رقماً بالضبط / The phone number must be exactly 11 digits";
const AGE_MSG = "العمر غير صالح (من 1 إلى 100) / Enter a valid age (1 to 100)";

// A guest's own phone: exactly 11 digits, nothing else (no +20, no spaces), and an Egyptian mobile prefix
const isElevenDigits = (v) => /^\d{11}$/.test(String(v == null ? "" : v).trim());

// Children: a date of birth each (max age 15). The checked list replaces the body's, so only clean data reaches the model.
// `existing` lets an old child (no date of birth) keep its stored age.
const childrenCheck = async (value, { req }) => {
    if (value === undefined) return true;
    let existing = [];
    if (req.params && req.params.id) {
        const g = await guestModel.findById(req.params.id).select("children").lean();
        existing = (g && g.children) || [];
    }
    const kids = sanitizeChildren(value, existing);
    if (kids.error) throw new Error(kids.error);
    req.body.children = kids.children;
    return true;
};

// @desc التحقق من صحة بيانات إنشاء ضيف جديد
const createGuestValidator = [
    check("name")
        .notEmpty().withMessage("اسم الضيف مطلوب")
        .custom((v) => String(v).trim().length >= 3).withMessage("يجب ألا يقل اسم الضيف عن 3 أحرف / The name must be at least 3 characters"),

    check("phone")
        .notEmpty().withMessage("رقم الهاتف مطلوب / Phone number is required")
        .bail()
        .custom(isElevenDigits).withMessage(PHONE_DIGITS_MSG)
        .bail()
        .custom((val) => PHONE_RE.test(normalizePhone(val))).withMessage("يجب إدخال رقم هاتف مصري صالح (يبدأ بـ 010 أو 011 أو 012 أو 015) / Enter a valid Egyptian mobile number (010, 011, 012 or 015)")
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
        .custom((val) => /^\d{1,3}$/.test(String(val).trim()) && Number(val) >= 1 && Number(val) <= 100).withMessage(AGE_MSG),

    check("gender")
        .notEmpty().withMessage("النوع مطلوب")
        .isIn(["male", "female"]).withMessage("النوع يجب أن يكون إما ذكر (male) أو أنثى (female)"),

    check("children").optional().custom(childrenCheck),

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
        .custom(isElevenDigits).withMessage(PHONE_DIGITS_MSG)
        .bail()
        .custom((val) => PHONE_RE.test(normalizePhone(val))).withMessage("يجب إدخال رقم هاتف مصري صالح (يبدأ بـ 010 أو 011 أو 012 أو 015) / Enter a valid Egyptian mobile number (010, 011, 012 or 015)")
        .bail()
        .custom(async (val, { req }) => {
            const taken = await guestModel.findOne({ phone: normalizePhone(val), _id: { $ne: req.params.id } }).select("_id").lean();
            if (taken) throw new Error("رقم الهاتف مسجل بالفعل لضيف آخر / This phone number is already registered");
            return true;
        }),

    check("age")
        .optional()
        .custom((val) => /^\d{1,3}$/.test(String(val).trim()) && Number(val) >= 1 && Number(val) <= 100).withMessage(AGE_MSG),

    check("children").optional().custom(childrenCheck),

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
