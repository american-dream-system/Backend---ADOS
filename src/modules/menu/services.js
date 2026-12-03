const { completeBlock, earnsPoints } = require("../../utils/orderRules");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const menuItemModel = require("./model");
const menuOrderModel = require("./orderModel");
const guestModel = require("../guests/model");
const LoyaltySettings = require("../loyalty/model");
const { createAndEmitNotification } = require("../notifications/services");
const { OrderError, wholeQty, round2, sendOrderError } = require("../../utils/orderPricing");
const { findRestaurantItem } = require("../../utils/catalogs");

// Delivery fee (free promotion): set here, never taken from the client. Delivery orders carry no VAT or service charge.
const DELIVERY_FEE = 0;

// @desc Middleware to resize and save uploaded menu item image
const resizeMenuItemImage = async (req, res, next) => {
    try {
        if (req.file) {
            const uploadDir = path.join("upload", "menu");
            if (!fs.existsSync(uploadDir)) {
                fs.mkdirSync(uploadDir, { recursive: true });
            }

            const fileName = `menu-${Date.now()}.jpeg`;
            await sharp(req.file.buffer)
                .resize(1024, 1024, {
                    fit: "inside",
                    withoutEnlargement: true,
                })
                .toFormat("jpeg")
                .jpeg({ quality: 90 })
                .toFile(path.join(uploadDir, fileName));

            req.body.image = `/upload/menu/${fileName}`;
        }
        next();
    } catch (error) {
        next(error);
    }
};

// @desc Seed items list representing the restaurant & cafe menu
const SEED_MENU_ITEMS = [
    {
        nameEn: "Artisanal Brioche Cheeseburger Meal",
        nameAr: "وجبة برجر البريوش بالجبنة الفاخرة",
        descEn: "Freshly grilled beef patty, melted cheddar, crispy shoestring fries & signature sauce",
        descAr: "برجر لحم مشوي طازج مع جبن الشيدر الذائب، بطاطس مقرمشة وصوص أمريكان دريم الخاص",
        price: 185,
        priceAfterDiscount: 165,
        category: "burgers",
        rating: 4.9,
        image: "/photo/kid-area-pic/Freshly grilled brioche cheeseburger with crispy shoestring fries and artisanal dip in craft takeaway presentation.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Waterfront Sunset Mixed Grill",
        nameAr: "مشاوي الواجهة المائية المشكلة",
        descEn: "Tender kebab skewers, shish tawook, grilled kofta, basmati rice & fresh salads",
        descAr: "كباب وكفتة وشيش طاووق متبل على الفحم يقدم مع أرز بسمتي وسلطات طازجة",
        price: 340,
        priceAfterDiscount: 310,
        category: "grills",
        rating: 5.0,
        image: "/photo/kid-area-pic/Canal-side sunset dinner terrace with warm string lights, dining tables, grilled meats, salads, and sparkling water.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Italian Stone-Baked Quattro Formaggi",
        nameAr: "بيتزا الأجبان الأربعة الحجرية",
        descEn: "Authentic thin crust pizza with mozzarella, parmesan, gorgonzola & fresh basil",
        descAr: "عجينة إيطالية هشة ومقرمشة مع مزيج 4 أجبان فاخرة وصلصة الطماطم الإيطالية",
        price: 175,
        priceAfterDiscount: 155,
        category: "pizza",
        rating: 4.8,
        image: "/photo/kid-area-pic/mosaic-card-2.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Island Breeze Mango Mocktail",
        nameAr: "كوكتيل نسيم الجزيرة بالمانجو",
        descEn: "Fresh Ismailia mango puree, passion fruit syrup, sparkling soda & mint",
        descAr: "مانجو إسماعيلية طازجة مع باشن فروت وصودا منعشة وأوراق النعناع",
        price: 70,
        priceAfterDiscount: 60,
        category: "drinks",
        rating: 4.9,
        image: "/photo/kid-area-pic/Image (1).png",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Iced Caramel Macchiato & Latte",
        nameAr: "آيسد كراميل ماكياتو ولاتيه إسباني",
        descEn: "Premium double espresso shots, chilled steamed milk & golden buttery caramel drizzle",
        descAr: "إسبريسو فاخر مع حليب بارد وصلصة كراميل غنية ومثلجة على ضفاف القناة",
        price: 65,
        priceAfterDiscount: 55,
        category: "coffee",
        rating: 4.8,
        image: "/photo/kid-area-pic/Image (2).png",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Super Kid Chicken Nuggets",
        nameAr: "وجبة ناجتس الدجاج الابطال",
        descEn: "6 pcs golden nuggets + french fries + apple juice",
        descAr: "٦ قطع ناجتس مقرمشة + بطاطس + عصير تفاح",
        price: 120,
        priceAfterDiscount: 110,
        category: "meals",
        rating: 4.9,
        image: "https://images.unsplash.com/photo-1562967914-608f82629710?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Mini Dream Cheeseburger",
        nameAr: "ميني تشيز برجر دريم",
        descEn: "Juicy beef mini patty + cheese + crispy fries",
        descAr: "برجر لحم بقري طازج + جبنة + بطاطس مقرمشة",
        price: 135,
        priceAfterDiscount: 125,
        category: "meals",
        rating: 4.8,
        image: "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Cheesy Kids Pizza Slice",
        nameAr: "شريحة بيتزا الموزاريلا",
        descEn: "Rich mozzarella cheese pizza slice with fresh tomato sauce",
        descAr: "شريحة بيتزا بجبن الموزاريلا الغنية وصلصة الطماطم",
        price: 95,
        priceAfterDiscount: 85,
        category: "meals",
        rating: 4.7,
        image: "https://images.unsplash.com/photo-1513104890138-7c749659a591?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Fresh Mango Sunshine Smoothie",
        nameAr: "سموذي المانجو الطازج",
        descEn: "100% real fresh mango juice topped with vanilla drizzle",
        descAr: "عصير مانجو طازج ١٠٠٪ مع لمسة فانيليا",
        price: 65,
        priceAfterDiscount: 55,
        category: "drinks",
        rating: 5.0,
        image: "https://images.unsplash.com/photo-1546173159-315724a31696?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Berry Blast Milkshake",
        nameAr: "ميلك شيك التوت البري",
        descEn: "Creamy strawberry & blueberry blend with whipped cream",
        descAr: "مزيج الفرولة والتوت البري مع الكريمة المخفوقة",
        price: 75,
        priceAfterDiscount: 65,
        category: "drinks",
        rating: 4.9,
        image: "https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Rainbow Ice Cream Sundae",
        nameAr: "آيس كريم رينبو صنداي",
        descEn: "3 scoops vanilla, chocolate & strawberry with sprinkles",
        descAr: "٣ بولات آيس كريم متنوعة مع السكر الملون",
        price: 70,
        priceAfterDiscount: 60,
        category: "sweets",
        rating: 4.9,
        image: "https://images.unsplash.com/photo-1563805042-7684c019e1cb?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Caramel Butter Popcorn Bucket",
        nameAr: "دلو بوب كورن بالكراميل",
        descEn: "Freshly popped warm popcorn with rich caramel coating",
        descAr: "فشار طازج وساخن بصلصة الكراميل الغنية",
        price: 55,
        priceAfterDiscount: 45,
        category: "sweets",
        rating: 4.8,
        image: "https://images.unsplash.com/photo-1585647347483-22b66260dfff?w=500&auto=format&fit=crop&q=80",
        isChefSpecial: false,
        available: true
    },
    {
        nameEn: "Classic Gourmet Smashed Burger",
        nameAr: "كلاسيك جورميه سماشد برجر",
        descEn: "Double smash patties, aged melted cheddar, crisp romaine, caramelized onions & signature house relish",
        descAr: "شريحتان سماش لحم بقري بلدي، شيدر معتق ذائب، خس مقرمش، بصل مكرمل وصوص دريم السري المميز",
        price: 180,
        priceAfterDiscount: 160,
        category: "burgers",
        rating: 4.9,
        image: "/photo/kid-area-pic/dish_burger.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Artisanal Margherita Bufala Pizza",
        nameAr: "بيتزا مارجريتا بوفالو الحرفية",
        descEn: "Hand-stretched Neapolitan crust, San Marzano tomato coulis, fresh buffalo mozzarella, fresh sweet basil",
        descAr: "عجينة نابوليتان هشة مخبوزة على الحجر، صلصة سان مارزانو، موزاريلا بافلو طازجة وريحان عطري",
        price: 220,
        priceAfterDiscount: 195,
        category: "pizza",
        rating: 4.9,
        image: "/photo/kid-area-pic/dish_pizza.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Iced Salted Caramel Barista Latte",
        nameAr: "آيسد سولتد كراميل باريستا لاتيه",
        descEn: "Double shot specialty espresso, silky steamed oat milk, handcrafted salted caramel drizzle over crystal ice",
        descAr: "دبل شوت إسبريسو كولومبي فاخر، حليب بارد حريري، صلصة كراميل مملح ومكعبات ثلج كريستالية",
        price: 90,
        priceAfterDiscount: 80,
        category: "coffee",
        rating: 4.8,
        image: "/photo/kid-area-pic/dish_latte.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "American Dream Crispy Deluxe Box",
        nameAr: "أمريكان دريم كريسبي ديلوكس بوكس",
        descEn: "Juicy craft burger, seasoned crinkle fries, creamy dipping sauce, and cold craft beverage in eco box",
        descAr: "برجر كرافت جوسي شهي، بطاطس كرينكل مقرمشة مبهرة، صوص تغميس كريمي ومشروب بارد في بوكس مميز",
        price: 260,
        priceAfterDiscount: 235,
        category: "meals",
        rating: 5.0,
        image: "/photo/kid-area-pic/dish_deluxe_box.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Decadent Valrhona Fudge Cake",
        nameAr: "كيك فادج شوكولاتة فالرونا الفاخرة",
        descEn: "Warm layered Belgian chocolate sponge, silky dark ganache, fresh canal raspberries & mint leaves",
        descAr: "طبقات كيك شوكولاتة بلجيكية دافئة غنية بالجناش الحريري، توت العليق الطازج وأوراق النعناع",
        price: 140,
        priceAfterDiscount: 125,
        category: "sweets",
        rating: 4.9,
        image: "/photo/kid-area-pic/dish_cake.png",
        isChefSpecial: true,
        available: true
    },
    {
        nameEn: "Passionfruit Mango Breeze Cooler",
        nameAr: "باشن فروت ومانجو بريز كولر المنعش",
        descEn: "Cold-pressed ripe mango, tangy passionfruit pulp, fresh mint leaves, crushed ice & sparkling soda",
        descAr: "عصير مانجو إسماعيلية طازج معصور بارداً، لب باشن فروت حامض حلو، نعناع طازج وصودا فوارة",
        price: 95,
        priceAfterDiscount: 85,
        category: "drinks",
        rating: 4.9,
        image: "/photo/kid-area-pic/dish_cooler.png",
        isChefSpecial: true,
        available: true
    }
];

// @desc Seed restaurant menu with default items
// @route POST /api/menu/seed
const seedMenu = async (req, res, next) => {
    try {
        const force = req.query.force === "true";
        const count = await menuItemModel.countDocuments();
        if (count > 0 && !force) {
            const items = await menuItemModel.find();
            return res.status(200).json({
                success: true,
                message: "قائمة الطعام ممتلئة بالفعل",
                count: items.length,
                data: items
            });
        }

        if (force) {
            await menuItemModel.deleteMany({});
        }

        const insertedItems = await menuItemModel.insertMany(SEED_MENU_ITEMS);
        res.status(201).json({
            success: true,
            message: `تم إضافة ${insertedItems.length} صنف إلى قائمة الطعام بنجاح`,
            count: insertedItems.length,
            data: insertedItems
        });
    } catch (error) {
        next(error);
    }
};

// @desc Create a new menu item
// @route POST /api/menu
const createMenuItem = async (req, res, next) => {
    try {
        const newItem = await menuItemModel.create(req.body);
        res.status(201).json({
            success: true,
            message: "تم إنشاء الصنف في قائمة الطعام بنجاح",
            data: newItem
        });
    } catch (error) {
        next(error);
    }
};

// @desc Get all menu items with search & filters
// @route GET /api/menu
const getAllMenuItems = async (req, res, next) => {
    try {
        const { category, search, isChefSpecial, available, minPrice, maxPrice, sort } = req.query;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 100;
        const skip = (page - 1) * limit;

        const filter = {};

        // Category filter
        if (category && category !== "all") {
            // Map common aliases
            if (category === "food") {
                filter.category = { $in: ["burgers", "pizza", "grills", "meals", "food"] };
            } else if (category === "cafe") {
                filter.category = { $in: ["coffee", "drinks", "cafe"] };
            } else if (category === "desserts") {
                filter.category = { $in: ["sweets", "desserts"] };
            } else {
                filter.category = category;
            }
        }

        // Available filter
        if (available !== undefined) {
            filter.available = available === "true";
        }

        // Chef special filter
        if (isChefSpecial !== undefined) {
            filter.isChefSpecial = isChefSpecial === "true";
        }

        // Price range filter
        if (minPrice || maxPrice) {
            filter.price = {};
            if (minPrice) filter.price.$gte = Number(minPrice);
            if (maxPrice) filter.price.$lte = Number(maxPrice);
        }

        // Search in English & Arabic titles/descriptions
        if (search) {
            const regex = new RegExp(search.trim(), "i");
            filter.$or = [
                { nameEn: regex },
                { nameAr: regex },
                { descEn: regex },
                { descAr: regex }
            ];
        }

        let sortOption = { createdAt: -1 };
        if (sort === "price_asc") sortOption = { price: 1 };
        if (sort === "price_desc") sortOption = { price: -1 };
        if (sort === "rating") sortOption = { rating: -1 };
        if (sort === "name") sortOption = { nameEn: 1 };

        const totalItems = await menuItemModel.countDocuments(filter);
        const items = await menuItemModel.find(filter)
            .sort(sortOption)
            .skip(skip)
            .limit(limit);

        res.status(200).json({
            success: true,
            count: items.length,
            total: totalItems,
            page,
            pages: Math.ceil(totalItems / limit) || 1,
            data: items
        });
    } catch (error) {
        next(error);
    }
};

// @desc Get distinct categories with item counts
// @route GET /api/menu/categories
const getCategories = async (req, res, next) => {
    try {
        const stats = await menuItemModel.aggregate([
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1 } }
        ]);

        const categories = stats.map(s => ({
            category: s._id,
            count: s.count
        }));

        res.status(200).json({
            success: true,
            data: categories
        });
    } catch (error) {
        next(error);
    }
};

// @desc Get a single menu item by ID
// @route GET /api/menu/:id
const getMenuItemById = async (req, res, next) => {
    try {
        const item = await menuItemModel.findById(req.params.id);
        if (!item) {
            return res.status(404).json({
                success: false,
                message: "الصنف غير موجود بقائمة الطعام"
            });
        }

        res.status(200).json({
            success: true,
            data: item
        });
    } catch (error) {
        next(error);
    }
};

// @desc Update a menu item by ID
// @route PUT /api/menu/:id
const updateMenuItem = async (req, res, next) => {
    try {
        const updatedItem = await menuItemModel.findByIdAndUpdate(
            req.params.id,
            req.body,
            { new: true, runValidators: true }
        );

        if (!updatedItem) {
            return res.status(404).json({
                success: false,
                message: "الصنف غير موجود للتعديل"
            });
        }

        res.status(200).json({
            success: true,
            message: "تم تحديث بيانات الصنف بنجاح",
            data: updatedItem
        });
    } catch (error) {
        next(error);
    }
};

// @desc Delete a menu item by ID
// @route DELETE /api/menu/:id
const deleteMenuItem = async (req, res, next) => {
    try {
        const item = await menuItemModel.findByIdAndDelete(req.params.id);
        if (!item) {
            return res.status(404).json({
                success: false,
                message: "الصنف غير موجود للحذف"
            });
        }

        res.status(200).json({
            success: true,
            message: "تم حذف الصنف من قائمة الطعام بنجاح"
        });
    } catch (error) {
        next(error);
    }
};

// @desc Place a quick or delivery food order
// @route POST /api/menu/order
const placeOrder = async (req, res, next) => {
    try {
        const {
            customerName,
            customerPhone,
            deliveryAddress,
            deliveryNotes,
            orderType = "delivery",
            items = [],
            paymentMethod = "cod",
            paymentProof,
            senderAccount,
            senderPhoneOrAccount,
            guest,
            user
        } = req.body;

        // InstaPay and Vodafone Cash orders must carry the number paid from and the payment screenshot;
        // the order then waits for the admin to verify the payment (paid is set by staff only)
        if (paymentMethod === "instapay" || paymentMethod === "vodafone_cash") {
            if (!String(senderAccount || senderPhoneOrAccount || "").trim() || !paymentProof) {
                return res.status(400).json({
                    success: false,
                    message: "الدفع عبر إنستاباي أو فودافون كاش يتطلب رقم الهاتف المحوَّل منه وصورة إيصال التحويل"
                });
            }
        }

        let parsedItems = items;
        if (typeof parsedItems === "string") {
            try { parsedItems = JSON.parse(parsedItems); } catch (e) { parsedItems = []; }
        }

        if (!Array.isArray(parsedItems) || parsedItems.length === 0) {
            return res.status(400).json({
                success: false,
                message: "قائمة الأصناف مطلوبة ويجب أن تحتوي على صنف واحد على الأقل"
            });
        }

        // Generate unique order code (AD-DLV-XXXX for delivery)
        const codeNumber = Math.floor(1000 + Math.random() * 9000);
        const orderCode = orderType === "delivery" ? `AD-DLV-${codeNumber}` : `ORD-${codeNumber}`;

        // Every line is priced from the menu in the database (Media "restaurant" items / combos, or a
        // MenuItem document). The client's price, line total, delivery fee and total are ignored.
        if (parsedItems.length > 100) {
            throw new OrderError("عدد أصناف الطلب كبير جداً", 400);
        }
        const merged = new Map();
        for (const item of parsedItems) {
            const id = String((item && (item.menuItem || item.id || item._id)) || "").trim();
            if (!id) throw new OrderError("كل صنف في الطلب يجب أن يحمل معرّف الصنف", 400);
            const qty = wholeQty(item.quantity ?? item.qty, { fallback: 1 });
            merged.set(id, (merged.get(id) || 0) + qty);
        }
        let subtotal = 0;
        const normalizedItems = [];
        for (const [id, rawQty] of merged) {
            const quantity = wholeQty(rawQty, { label: "كمية الصنف" });
            const found = await findRestaurantItem(id);
            if (!found) {
                throw new OrderError(`الصنف غير موجود أو غير متاح حالياً: ${id}`, 404);
            }
            const lineTotal = round2(found.price * quantity);
            subtotal = round2(subtotal + lineTotal);
            normalizedItems.push({
                menuItem: found.menuItem,
                nameEn: found.titleEn || found.titleAr || "Menu Item",
                nameAr: found.titleAr || found.titleEn || "صنف من القائمة",
                price: found.price,
                quantity,
                lineTotal
            });
        }

        const deliveryFee = orderType === "delivery" ? DELIVERY_FEE : 0;
        const totalAmount = round2(subtotal + deliveryFee);

        // Auto determine payment status
        // A client may only ask for "pending" / "pending_verification"; "paid" is set by staff
        let paymentStatus = ["pending", "pending_verification"].includes(req.body.paymentStatus) ? req.body.paymentStatus : undefined;
        if (!paymentStatus) {
            if (paymentMethod === "instapay" || paymentMethod === "vodafone_cash") {
                paymentStatus = "pending_verification";
            } else {
                paymentStatus = "pending";
            }
        }

        // Retrieve loyalty settings to compute points earned
        let pointsEarnedRate = 1;
        try {
            const loyaltySettings = await LoyaltySettings.getSettings();
            if (loyaltySettings && loyaltySettings.isEnabled && loyaltySettings.pointsEarnedPerEgp !== undefined) {
                pointsEarnedRate = loyaltySettings.pointsEarnedPerEgp;
            }
        } catch (e) {}

        const totalPoints = Math.round(subtotal * pointsEarnedRate);

        // Resolve target guest by ID, req.user/req.guest, or customerPhone
        let targetGuest = null;
        const candidateGuestId = guest || (req.user && req.user.guestId ? req.user.guestId : undefined);
        if (candidateGuestId) {
            targetGuest = await guestModel.findById(candidateGuestId);
        }
        if (!targetGuest && customerPhone) {
            const cleanPhone = String(customerPhone).trim().replace(/\s+/g, "");
            const localPhone = cleanPhone.startsWith("+20") ? "0" + cleanPhone.substring(3) : cleanPhone;
            targetGuest = await guestModel.findOne({
                $or: [
                    { phone: cleanPhone },
                    { phone: localPhone }
                ]
            });
        }

        // Points are never granted at order time. They are granted by updateOrderStatus once the payment is
        // confirmed (InstaPay / Vodafone Cash: paymentStatus "paid") or the cash order is delivered.
        const pointsAwarded = false;
        const guestLatestPoints = targetGuest ? targetGuest.points : undefined;

        const newOrder = await menuOrderModel.create({
            orderCode,
            guest: targetGuest ? targetGuest._id : (guest || (req.user && req.user.guestId ? req.user.guestId : undefined)),
            user: user || (req.user && req.user._id ? req.user._id : undefined),
            customerName: customerName || "Guest Customer",
            customerPhone: customerPhone || "N/A",
            deliveryAddress: deliveryAddress || "Dine-in / Pickup",
            deliveryNotes: deliveryNotes || "",
            orderType,
            items: normalizedItems,
            subtotal,
            deliveryFee,
            totalAmount,
            totalPoints,
            pointsAwarded,
            pointsOnPayment: true,
            paymentMethod,
            paymentStatus,
            paymentProof,
            senderAccount: senderAccount || senderPhoneOrAccount || "",
            status: "pending"
        });

        // Broadcast real-time notification to dashboard
        try {
            await createAndEmitNotification({
                title: "طلب مطعم وكافيه جديد!",
                message: `طلب طعام جديد #${newOrder.orderCode} للعميل ${customerName || "عميل"} بقيمة ${totalAmount} ج.م (${orderType === 'delivery' ? 'دليفري' : 'داين إن / استلام'})`,
                type: "restaurant_order",
                orderCode: newOrder.orderCode,
                orderId: newOrder._id,
                orderModelRef: "MenuOrder",
                customerName: customerName || "عميل",
                customerPhone: customerPhone || "",
                amount: totalAmount,
                metadata: {
                    order: newOrder,
                    itemsCount: (normalizedItems || []).length,
                    orderType,
                    paymentMethod,
                    paymentStatus
                }
            });
        } catch (notifErr) {
            console.error("[createOrder] Notification error:", notifErr.message);
        }

        res.status(201).json({
            success: true,
            message: "تم استلام الطلب بنجاح",
            orderId: newOrder.orderCode,
            orderCode: newOrder.orderCode,
            data: newOrder,
            items: newOrder.items,
            pointsEarned: 0,
            currentPoints: guestLatestPoints
        });
    } catch (error) {
        if (sendOrderError(res, error)) return;
        next(error);
    }
};

// @desc Get all restaurant food orders
// @route GET /api/menu/orders
const getAllOrders = async (req, res, next) => {
    try {
        const { status, phone, orderType } = req.query;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        const filter = {};
        if (status) filter.status = status;
        if (orderType) filter.orderType = orderType;
        if (phone) filter.customerPhone = new RegExp(phone.trim(), "i");

        const totalOrders = await menuOrderModel.countDocuments(filter);
        const orders = await menuOrderModel.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);

        res.status(200).json({
            success: true,
            count: orders.length,
            total: totalOrders,
            page,
            pages: Math.ceil(totalOrders / limit) || 1,
            data: orders
        });
    } catch (error) {
        next(error);
    }
};

// @desc Get an order by ID or orderCode
// @route GET /api/menu/orders/:id
const getOrderById = async (req, res, next) => {
    try {
        const { id } = req.params;
        const cleanId = String(id || "").trim().replace(/^#/, "");
        let order;

        if (cleanId.startsWith("ORD-") || cleanId.startsWith("AD-DLV-")) {
            order = await menuOrderModel.findOne({ orderCode: cleanId });
        } else if (cleanId.match(/^[0-9a-fA-F]{24}$/)) {
            order = await menuOrderModel.findById(cleanId);
        } else {
            order = await menuOrderModel.findOne({ orderCode: cleanId });
        }

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "الطلب غير موجود"
            });
        }

        res.status(200).json({
            success: true,
            data: order
        });
    } catch (error) {
        next(error);
    }
};

// @desc Update an order status
// @route PUT /api/menu/orders/:id/status
const updateOrderStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { status, paymentStatus, deliveryNotes, notes, paymentMethod } = req.body;
        const updates = {};

        if (status) {
            // "Confirmed" is no longer a status: pending, processing (preparing / out for delivery), completed (delivered) or cancelled
            const allowedStatuses = ["pending", "preparing", "out_for_delivery", "delivered", "cancelled"];
            if (!allowedStatuses.includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: `حالة الطلب غير صالحة، الحالات المتاحة هي: ${allowedStatuses.join(", ")}`
                });
            }
            updates.status = status;
        }

        if (paymentStatus) {
            const allowedPaymentStatuses = ["pending", "pending_verification", "paid", "failed"];
            if (!allowedPaymentStatuses.includes(paymentStatus)) {
                return res.status(400).json({
                    success: false,
                    message: `حالة الدفع غير صالحة، الحالات المتاحة هي: ${allowedPaymentStatuses.join(", ")}`
                });
            }
            updates.paymentStatus = paymentStatus;
        }

        if (paymentMethod) {
            updates.paymentMethod = paymentMethod;
        }

        if (deliveryNotes !== undefined) {
            updates.deliveryNotes = deliveryNotes;
        } else if (notes !== undefined) {
            updates.deliveryNotes = notes;
        }

        const cleanId = String(id || "").trim().replace(/^#/, "");
        let query;
        if (cleanId.startsWith("ORD-") || cleanId.startsWith("AD-DLV-")) {
            query = { orderCode: cleanId };
        } else if (cleanId.match(/^[0-9a-fA-F]{24}$/)) {
            query = { _id: cleanId };
        } else {
            query = { orderCode: cleanId };
        }

        // Completing (delivered): only a paid order, never a cancelled one
        if (updates.status === "delivered") {
            const current = await menuOrderModel.findOne(query);
            if (current) {
                const block = completeBlock({ status: current.status === "delivered" ? "pending" : current.status, paymentStatus: current.paymentStatus }, updates.paymentStatus);
                if (block) return res.status(409).json({ success: false, code: block.code, message: block.message });
            }
        }

        const order = await menuOrderModel.findOneAndUpdate(query, updates, { new: true });

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "الطلب غير موجود"
            });
        }

        // Loyalty points: granted once, when the order is completed (delivered) AND its payment is paid, whichever comes last.
        // Revoked if the order is cancelled or the payment fails.
        const payable = earnsPoints(order);
        const dead = order.status === "cancelled" || order.paymentStatus === "failed";
        if (order.guest && order.totalPoints > 0) {
            if (!dead && payable && order.pointsOnPayment === true) {
                const claimed = await menuOrderModel.findOneAndUpdate(
                    { _id: order._id, pointsAwarded: false },
                    { pointsAwarded: true },
                    { new: true }
                );
                if (claimed) {
                    await guestModel.findByIdAndUpdate(order.guest, { $inc: { points: order.totalPoints } });
                    order.pointsAwarded = true;
                }
            } else if (dead && order.pointsAwarded) {
                const revoked = await menuOrderModel.findOneAndUpdate(
                    { _id: order._id, pointsAwarded: true },
                    { pointsAwarded: false },
                    { new: true }
                );
                if (revoked) {
                    await guestModel.findByIdAndUpdate(order.guest, { $inc: { points: -order.totalPoints } });
                    order.pointsAwarded = false;
                }
            }
        }

        res.status(200).json({
            success: true,
            message: "تم تحديث حالة الطلب بنجاح",
            data: order
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    resizeMenuItemImage,
    seedMenu,
    createMenuItem,
    getAllMenuItems,
    getCategories,
    getMenuItemById,
    updateMenuItem,
    deleteMenuItem,
    placeOrder,
    getAllOrders,
    getOrderById,
    updateOrderStatus
};
