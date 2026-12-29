<?php

declare(strict_types=1);

use MauticPlugin\ArinoxOutreachBundle\Controller\LeadFinderController;

return [
    'name'        => 'Arinox Outreach',
    'description' => 'Find leads by industry, stop on reply, release new people slowly.',
    'version'     => '1.0.0',
    'author'      => 'Arinox',
    'routes'      => [
        'main' => [
            'arinox_outreach_index' => [
                'path'       => '/outreach',
                'controller' => LeadFinderController::class.'::indexAction',
            ],
            'arinox_outreach_search' => [
                'path'       => '/outreach/search',
                'controller' => LeadFinderController::class.'::searchAction',
                'method'     => 'POST',
            ],
            'arinox_outreach_people' => [
                'path'       => '/outreach/people',
                'controller' => LeadFinderController::class.'::peopleAction',
                'method'     => 'POST',
            ],
            'arinox_outreach_add' => [
                'path'       => '/outreach/add',
                'controller' => LeadFinderController::class.'::addAction',
                'method'     => 'POST',
            ],
        ],
    ],
    'menu' => [
        'main' => [
            'arinox.outreach.menu' => [
                'id'        => 'arinox_outreach_index',
                'route'     => 'arinox_outreach_index',
                'access'    => 'outreach:leads:view',
                'iconClass' => 'ri-user-search-line',
                'priority'  => 65,
            ],
        ],
    ],
];
