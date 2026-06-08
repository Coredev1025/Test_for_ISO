function deriveExpectedServiceKey(categoryLabelName) {
    let expectedKey = '';
    if (categoryLabelName.includes('Home Support')) expectedKey = 'homeSupport';
    else if (categoryLabelName.includes('Short') || categoryLabelName.includes('Short-term')) {
        expectedKey = 'assistiveTechnologyShortTerm';
    } else if (categoryLabelName.includes('Ongoing')) expectedKey = 'assistiveTechnologyOngoing';
    else if (categoryLabelName.includes('Home Modification')) expectedKey = 'homeModification';
    else if (categoryLabelName.includes('Health Professional')) expectedKey = 'healthProfessional';
    else if (categoryLabelName.includes('Wraparound')) expectedKey = 'wraparound';
    return expectedKey;
}

function ruleMisalignmentNoSelection(c) {
    if (c.numGroupsSelectedExclWrap === 0 && c.countWraparound === 0 && c.expectedKey) {
        return {
            statusColor: '#C60909',
            integrationMsg:
                'Error: Misalignment of Service Category. The selected service does not match the assigned service category.',
        };
    }
    return null;
}

function ruleMultipleInAnyGroup(c) {
    if (c.hasMultipleInAnyGroup) {
        return {
            statusColor: '#EE691E',
            integrationMsg: 'Error: Multiple Services within a Group. Please select only one service in each group.',
        };
    }
    return null;
}

function ruleMultipleServiceGroups(c) {
    if (c.numGroupsSelectedExclWrap > 1) {
        return {
            statusColor: '#EE691E',
            integrationMsg:
                'Error: Multiple Service Groups. Please select only one service group (Wraparound can be combined with other categories except Home Support).',
        };
    }
    return null;
}

function ruleWraparoundStandalone(c) {
    if (c.wraparoundSelected && c.numGroupsSelectedExclWrap === 0) {
        return {
            statusColor: '#CA56A8',
            integrationMsg:
                'Error: Wraparound cannot be chosen as a Standalone Service. Please select a service category (except Home Support).',
        };
    }
    return null;
}

function ruleWraparoundWithHomeSupport(c) {
    if (c.wraparoundSelected && c.countHS > 0) {
        return {
            statusColor: '#3578D1',
            integrationMsg:
                'Error: Wraparound is NOT Applicable. The selected service does not support Wraparound according to Aged Care Pricing guidelines.',
        };
    }
    return null;
}

function ruleWraparoundNotApplicableOnSelectedService(c) {
    if (!c.wraparoundSelected) {
        return null;
    }
    const selectedService =
        c.homeSupportValues ||
        c.assistiveTechnologyShortTermValues ||
        c.assistiveTechnologyOngoingValues ||
        c.homeModificationValues ||
        c.healthProfessionalValues;

    if (!selectedService?.wraparound) {
        return null;
    }
    const wraparoundValue = selectedService.wraparound.toLowerCase();
    if (wraparoundValue.includes('not applicable') || wraparoundValue.includes('n/a')) {
        return {
            statusColor: '#3578D1',
            integrationMsg:
                'Error: Wraparound is NOT Applicable. The selected service does not support Wraparound according to Aged Care Pricing guidelines.',
        };
    }
    return null;
}

function inferWraparoundPrefix(wraparoundCategoryLabelName) {
    if (typeof wraparoundCategoryLabelName !== 'string') {
        return '';
    }
    if (wraparoundCategoryLabelName.includes('AT')) return 'AT';
    if (wraparoundCategoryLabelName.includes('HM')) return 'HM';
    return '';
}

function inferSelectedMainPrefix(categoryLabelName, countHM, countATShort, countATOngoing) {
    if (
        categoryLabelName.includes('Home Modification') ||
        categoryLabelName.includes('(HM)') ||
        categoryLabelName.includes('HM Health Professional')
    ) {
        return 'HM';
    }
    if (
        categoryLabelName.includes('Assistive Technology') ||
        categoryLabelName.includes('(AT)') ||
        categoryLabelName.includes('AT Health Professional')
    ) {
        return 'AT';
    }
    if (categoryLabelName.includes('Wraparound')) {
        if (countHM > 0) return 'HM';
        if (countATShort > 0 || countATOngoing > 0) return 'AT';
    }
    return '';
}

function inferWraparoundDescPrefix(wraparoundValues) {
    if (!wraparoundValues?.wraparoundDescription || typeof wraparoundValues.wraparoundDescription !== 'string') {
        return '';
    }
    if (wraparoundValues.wraparoundDescription.includes('AT')) return 'AT';
    if (wraparoundValues.wraparoundDescription.includes('HM')) return 'HM';
    return '';
}

function ruleWraparoundCategoryMisalignment(c) {
    if (!c.wraparoundSelected || !c.wraparoundCategoryLabelName) {
        return null;
    }

    const wraparoundPrefix = inferWraparoundPrefix(c.wraparoundCategoryLabelName);
    const selectedMainPrefix = inferSelectedMainPrefix(
        c.categoryLabelName,
        c.countHM,
        c.countATShort,
        c.countATOngoing,
    );
    const wraparoundDescPrefix = inferWraparoundDescPrefix(c.wraparoundValues);

    const misalignedMain =
        wraparoundPrefix && selectedMainPrefix && wraparoundPrefix !== selectedMainPrefix;
    const misalignedDesc =
        wraparoundPrefix && wraparoundDescPrefix && wraparoundPrefix !== wraparoundDescPrefix;

    if (misalignedMain || misalignedDesc) {
        return {
            statusColor: '#D99C05',
            integrationMsg:
                'Error: Misalignment of Wraparound Category. The starting letters of the selected Wraparound do not match the Wraparound Category.',
        };
    }
    return null;
}

function ruleSingleGroupCategoryMisalignment(c) {
    if (c.numGroupsSelectedExclWrap !== 1) {
        return null;
    }
    const selectedKey = ['homeSupport', 'assistiveTechnologyShortTerm', 'assistiveTechnologyOngoing', 'homeModification', 'healthProfessional'].filter(
        (k, idx) => c.nonWrapCounts[idx] > 0,
    )[0];
    if (c.expectedKey && c.expectedKey !== 'wraparound' && selectedKey !== c.expectedKey) {
        return {
            statusColor: '#C60909',
            integrationMsg:
                'Error: Misalignment of Service Category. The selected service does not match the assigned service category.',
        };
    }
    return null;
}

function ruleAlignedSuccess(c) {
    const anySelected = c.numGroupsSelectedExclWrap + c.countWraparound > 0;
    if (!anySelected) {
        return null;
    }
    return {
        statusColor: '#388903',
        integrationMsg: 'Aligned and Correct Selection.',
    };
}

/**
 * Computes configuration status color + integration message (ISO+ item update).
 */
export function computeAgedCareConfigurationStatus(input) {
    const categoryLabelName = input.categoryLabelName;
    const expectedKey = deriveExpectedServiceKey(categoryLabelName);

    const c = {
        ...input,
        expectedKey,
    };

    const orderedRules = [
        ruleMisalignmentNoSelection,
        ruleMultipleInAnyGroup,
        ruleMultipleServiceGroups,
        ruleWraparoundStandalone,
        ruleWraparoundWithHomeSupport,
        ruleWraparoundNotApplicableOnSelectedService,
        ruleWraparoundCategoryMisalignment,
        ruleSingleGroupCategoryMisalignment,
    ];

    let statusColor = '';
    let integrationMsg = '';

    for (const rule of orderedRules) {
        const hit = rule(c);
        if (hit) {
            statusColor = hit.statusColor;
            integrationMsg = hit.integrationMsg;
            break;
        }
    }

    if (!statusColor) {
        const successHit = ruleAlignedSuccess(c);
        if (successHit) {
            statusColor = successHit.statusColor;
            integrationMsg = successHit.integrationMsg;
        }
    }

    return { statusColor, integrationMsg };
}
