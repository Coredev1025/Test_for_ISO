function emptyPlan() {
    return { selectedMainService: null, servicePlanIdValue: '' };
}

function servicePlanWithOptionalWrapDescription(fullName, wraparoundValues, serviceName) {
    if (wraparoundValues?.wraparoundDescription) {
        return `${fullName}${wraparoundValues.wraparoundDescription} for ${serviceName}`;
    }
    return fullName + serviceName;
}

function pickHomeSupport(ctx) {
    if (!ctx.homeSupportValues) return emptyPlan();
    return {
        selectedMainService: ctx.homeSupportValues,
        servicePlanIdValue: ctx.fullName + ctx.homeSupportValues.service,
    };
}

function pickAssistiveShort(ctx) {
    if (!ctx.assistiveTechnologyShortTermValues) return emptyPlan();
    const v = ctx.assistiveTechnologyShortTermValues;
    return {
        selectedMainService: v,
        servicePlanIdValue: servicePlanWithOptionalWrapDescription(ctx.fullName, ctx.wraparoundValues, v.service),
    };
}

function pickAssistiveOngoing(ctx) {
    if (!ctx.assistiveTechnologyOngoingValues) return emptyPlan();
    const v = ctx.assistiveTechnologyOngoingValues;
    return {
        selectedMainService: v,
        servicePlanIdValue: servicePlanWithOptionalWrapDescription(ctx.fullName, ctx.wraparoundValues, v.service),
    };
}

function pickHomeModification(ctx) {
    if (!ctx.homeModificationValues) return emptyPlan();
    const v = ctx.homeModificationValues;
    return {
        selectedMainService: v,
        servicePlanIdValue: servicePlanWithOptionalWrapDescription(ctx.fullName, ctx.wraparoundValues, v.service),
    };
}

function pickHealthProfessional(ctx) {
    if (!ctx.healthProfessionalValues) return emptyPlan();
    const v = ctx.healthProfessionalValues;
    return {
        selectedMainService: v,
        servicePlanIdValue: servicePlanWithOptionalWrapDescription(ctx.fullName, ctx.wraparoundValues, v.service),
    };
}

function pickAtHmWraparound(ctx) {
    const selectedMainService =
        ctx.assistiveTechnologyShortTermValues ||
        ctx.assistiveTechnologyOngoingValues ||
        ctx.homeModificationValues ||
        ctx.healthProfessionalValues ||
        ctx.homeSupportValues ||
        null;

    let servicePlanIdValue = '';
    if (ctx.wraparoundValues?.wraparoundDescription) {
        let nextServicePlanIdValue = `${ctx.fullName}${ctx.wraparoundValues.wraparoundDescription}`;

        const companionService =
            ctx.assistiveTechnologyShortTermValues?.service ||
            ctx.assistiveTechnologyOngoingValues?.service ||
            ctx.homeModificationValues?.service ||
            ctx.healthProfessionalValues?.service;

        if (companionService) {
            nextServicePlanIdValue = `${ctx.fullName}${ctx.wraparoundValues.wraparoundDescription} for ${companionService}`;
        }

        servicePlanIdValue = nextServicePlanIdValue;
    }

    return { selectedMainService, servicePlanIdValue };
}

const SERVICE_CATEGORY_RESOLVERS = {
    '🧑‍⚕️ Home Support (HS)': pickHomeSupport,
    '🦽 Assistive Technology (AT) - Short-term': pickAssistiveShort,
    '🦼 Assistive Technology (AT) - Ongoing': pickAssistiveOngoing,
    '🛠️ Home Modification (HM)': pickHomeModification,
    '🩺 AT Health Professional': pickHealthProfessional,
    '🩺 HM Health Professional': pickHealthProfessional,
    '📌 AT Wraparound': pickAtHmWraparound,
    '📌 HM Wraparound': pickAtHmWraparound,
};

export function buildParticipantFullNameFromProfile(participantsProfileValues) {
    let fullName = '';
    if (!participantsProfileValues) {
        return fullName;
    }
    fullName = participantsProfileValues?.fullName;
    if (fullName === '' || fullName == null || fullName === undefined) {
        if (
            participantsProfileValues?.firstName != '' &&
            participantsProfileValues?.firstName != null &&
            participantsProfileValues?.firstName !== undefined
        ) {
            fullName = participantsProfileValues?.firstName;
        }
        if (
            participantsProfileValues?.lastName != '' &&
            participantsProfileValues?.lastName != null &&
            participantsProfileValues?.lastName !== undefined
        ) {
            fullName = (fullName ? `${fullName} ` : '') + participantsProfileValues?.lastName;
        }
    }
    if (fullName !== '') {
        fullName += ' - ';
    }
    return fullName;
}

export function resolveServicePlanByCategoryLabel(serviceCategoryLabelName, ctx) {
    const resolver = SERVICE_CATEGORY_RESOLVERS[serviceCategoryLabelName];
    if (!resolver) {
        return emptyPlan();
    }
    return resolver(ctx);
}

export function parseContributionPctFromGuideline(guideline) {
    if (!guideline) return 0;
    const text = guideline.toString();
    const first = text.includes('-') ? text.split('-')[0] : text;
    const parsed = parseFloat(first);
    return Number.isFinite(parsed) ? parsed : 0;
}
