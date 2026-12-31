/* eslint-env jest */
import React from 'react';
import { shallow } from 'enzyme';
import { Divider } from 'material-ui';
import Popover from '../js/components/Popover';

describe('Popover', () => {
  it('scrolls the body, so that long text can be read', () => {
    const wrapper = shallow(<Popover popoverVisibility={true} title="Title" bodyText="Body"/>);
    const scrolling = wrapper.findWhere(node => node.type() === 'div' && (node.prop('style') || {}).overflowY === 'auto');
    expect(scrolling.text()).toEqual('Body');
    expect(wrapper.find(Divider)).toHaveLength(1);
  });

  it('has no divider without a title, but can still be closed', () => {
    const wrapper = shallow(<Popover popoverVisibility={true} title={null} bodyText="Body"/>);
    expect(wrapper.find(Divider)).toHaveLength(0);
    expect(wrapper.find({ glyph: 'remove' })).toHaveLength(1);
  });
});
