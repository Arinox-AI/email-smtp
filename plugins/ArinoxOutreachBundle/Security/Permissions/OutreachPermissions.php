<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Security\Permissions;

use Mautic\CoreBundle\Security\Permissions\AbstractPermissions;
use Symfony\Component\Form\FormBuilderInterface;

class OutreachPermissions extends AbstractPermissions
{
    /**
     * @param mixed[] $params
     */
    public function __construct(array $params)
    {
        parent::__construct($params);

        $this->addStandardPermissions(['leads'], false);
    }

    public function getName(): string
    {
        return 'outreach';
    }

    public function buildForm(FormBuilderInterface &$builder, array $options, array $data): void
    {
        $this->addStandardFormFields('outreach', 'leads', $builder, $data);
    }
}
