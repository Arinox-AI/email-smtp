<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Integration;

use Mautic\IntegrationsBundle\Integration\BasicIntegration;
use Mautic\IntegrationsBundle\Integration\Interfaces\BasicInterface;

class ArinoxOutreachIntegration extends BasicIntegration implements BasicInterface
{
    public const NAME = 'ArinoxOutreach';

    public function getName(): string
    {
        return self::NAME;
    }

    public function getDisplayName(): string
    {
        return 'Arinox Outreach';
    }

    public function getIcon(): string
    {
        return 'plugins/ArinoxOutreachBundle/Assets/img/icon.svg';
    }
}
