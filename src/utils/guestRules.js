// property-wise rule. Key = propertyId (URL me propertyId=58424)
export const FREE_CHILD_RULES = {
    "58424": { freeChildAge: 6, freeChildrenPerRoom: 1 }, // Qila Tatarpur
};

export function getFreeChildRule(propertyId) {
    return FREE_CHILD_RULES[String(propertyId)] || null;
}

// Search room ke guests ko "effective" guests me convert karta hai
export function splitGuests({ adults = 0, children = 0, childAges = [] } = {}, rule) {
    if (!rule || !Array.isArray(childAges)) {
        return { adults, children, freeChildren: 0 };
    }
    let older = 0;
    let young = 0;
    childAges.forEach((age) => {
        if (age === "" || age == null) return;
        Number(age) > rule.freeChildAge ? older++ : young++;
    });
    const freeChildren = Math.min(young, rule.freeChildrenPerRoom);
    return {
        adults: adults + older,          // 6 se bade = adult
        children: young - freeChildren,  // free ke baad bache hue chhote bache
        freeChildren,                    // limits me count nahi honge
    };
}