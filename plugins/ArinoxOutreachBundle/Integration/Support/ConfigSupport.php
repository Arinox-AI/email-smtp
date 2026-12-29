<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Integration\Support;

use Mautic\IntegrationsBundle\Integration\DefaultConfigFormTrait;
use Mautic\IntegrationsBundle\Integration\Interfaces\ConfigFormAuthInterface;
use Mautic\IntegrationsBundle\Integration\Interfaces\ConfigFormFeatureSettingsInterface;
use Mautic\IntegrationsBundle\Integration\Interfaces\ConfigFormInterface;
use MauticPlugin\ArinoxOutreachBundle\Form\Type\AuthType;
use MauticPlugin\ArinoxOutreachBundle\Form\Type\FeaturesType;
use MauticPlugin\ArinoxOutreachBundle\Integration\ArinoxOutreachIntegration;

final class ConfigSupport extends ArinoxOutreachIntegration implements ConfigFormInterface, ConfigFormAuthInterface, ConfigFormFeatureSettingsInterface
{
    use DefaultConfigFormTrait;

    public function getAuthConfigFormName(): string
    {
        return AuthType::class;
    }

    public function getFeatureSettingsConfigFormName(): string
    {
        return FeaturesType::class;
    }
}
