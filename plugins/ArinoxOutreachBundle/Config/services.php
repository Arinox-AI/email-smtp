<?php

declare(strict_types=1);

use Mautic\CoreBundle\DependencyInjection\MauticCoreExtension;
use MauticPlugin\ArinoxOutreachBundle\Integration\ArinoxOutreachIntegration;
use MauticPlugin\ArinoxOutreachBundle\Integration\Support\ConfigSupport;
use Symfony\Component\DependencyInjection\Loader\Configurator\ContainerConfigurator;

return function (ContainerConfigurator $configurator): void {
    $services = $configurator->services()
        ->defaults()
        ->autowire()
        ->autoconfigure()
        ->public();

    $services->load('MauticPlugin\\ArinoxOutreachBundle\\', '../')
        ->exclude('../{'.implode(',', array_merge(MauticCoreExtension::DEFAULT_EXCLUDES, ['Assets', 'cron', 'Reply/Message.php'])).'}');

    $services->alias('mautic.integration.arinoxoutreach', ArinoxOutreachIntegration::class);
    $services->alias('mautic.integration.arinoxoutreach.config', ConfigSupport::class);
};
